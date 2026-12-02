// Package ttlcache is a bounded, sharded read-through cache with a fresh
// TTL, an optional stale window used only when a reload fails, and one load
// per key at a time (singleflight), so an expired hot key costs one backend
// call instead of one per concurrent request.
//
// Entries are kept per shard in a list ordered by load time. Expired entries
// are dropped from its head on every insert, and when a shard is full the
// oldest entry goes: eviction is O(1), never a scan under the lock.
package ttlcache

import (
	"context"
	"fmt"
	"hash/maphash"
	"math"
	"math/bits"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/sync/singleflight"
)

// Forever as Stale serves the last loaded value on every failed reload,
// however old it is.
const Forever = time.Duration(math.MaxInt64)

// Options configures a Cache. Load is required.
type Options[V any] struct {
	// TTL is how long a loaded value is served without reloading.
	TTL time.Duration
	// Stale is how long after its load a value is still served when a
	// reload fails. Zero (or anything not above TTL) never serves stale.
	Stale time.Duration
	// MaxEntries bounds the cache; 0 means unbounded.
	MaxEntries int
	// Now is the clock (time.Now when nil).
	Now func() time.Time
	// Load fetches key. It runs once per key at a time, with the context
	// of the caller that started it, detached from its cancellation (the
	// deadline is kept) so one caller giving up does not fail the others.
	Load func(ctx context.Context, key string) (V, error)
	// Keep, when set, decides whether a loaded value is cached at all;
	// rejected values are returned to the callers but never stored.
	Keep func(V) bool
	// Admit, when set, decides whether a value may take a slot while the
	// cache is full of live entries; rejected values are not stored and
	// OnSkip is called. Admitted values evict the oldest entry (OnEvict).
	Admit   func(V) bool
	OnSkip  func()
	OnEvict func()
}

// Cache maps string keys to values of type V.
type Cache[V any] struct {
	o      Options[V]
	keep   time.Duration // past this age an entry is useless, even as a fallback
	seed   uint64
	shift  uint // 64 - log2(len(shards)); top bits of spread pick the shard
	shards []shard[V]
	group  atomic.Pointer[singleflight.Group]
}

type node[V any] struct {
	key        string
	val        V
	at         time.Time // when its load started
	fresh      time.Time // at + TTL
	prev, next *node[V]
}

type shard[V any] struct {
	mu         sync.Mutex
	m          map[string]*node[V]
	head, tail *node[V] // head is the oldest load
	limit      int      // 0 = unbounded
	epoch      uint64   // bumped by Delete and Clear: loads started before do not store
	_          [64]byte // keeps neighbouring shard locks off one cache line
}

// minPerShard keeps small caches on one shard, so their bound stays exact
// and tests can reason about eviction order.
const minPerShard = 1024

const maxShards = 32

// New returns a cache configured by o.
func New[V any](o Options[V]) *Cache[V] {
	if o.Load == nil {
		panic("ttlcache: Options.Load is required")
	}
	if o.Now == nil {
		o.Now = time.Now
	}
	n := maxShards
	if o.MaxEntries > 0 {
		for n > 1 && o.MaxEntries/n < minPerShard {
			n /= 2
		}
	}
	c := &Cache[V]{o: o, keep: max(o.TTL, o.Stale), seed: maphash.Bytes(maphash.MakeSeed(), nil), shift: uint(64 - bits.TrailingZeros(uint(n))), shards: make([]shard[V], n)}
	for i := range c.shards {
		c.shards[i].m = map[string]*node[V]{}
		if o.MaxEntries > 0 {
			c.shards[i].limit = max(1, o.MaxEntries/n)
		}
	}
	c.group.Store(new(singleflight.Group))
	return c
}

func (c *Cache[V]) shard(key string) *shard[V] {
	if len(c.shards) == 1 {
		return &c.shards[0]
	}
	return &c.shards[spread(c.seed, key)>>c.shift]
}

// Get returns the cached value while fresh; otherwise it loads it (one
// load per key, shared by every concurrent caller). When the load fails,
// a value younger than Stale is returned instead of the error.
func (c *Cache[V]) Get(ctx context.Context, key string) (V, error) {
	now := c.o.Now()
	sh := c.shard(key)
	sh.mu.Lock()
	n, ok := sh.m[key]
	if ok && now.Before(n.fresh) {
		v := n.val
		sh.mu.Unlock()
		return v, nil
	}
	var v V
	var at time.Time
	if ok {
		v, at = n.val, n.at
	}
	sh.mu.Unlock()
	got, err := c.load(ctx, sh, key)
	if err != nil {
		if ok && now.Sub(at) < c.o.Stale {
			return v, nil
		}
		var zero V
		return zero, err
	}
	return got, nil
}

func (c *Cache[V]) load(ctx context.Context, sh *shard[V], key string) (V, error) {
	ch := c.group.Load().DoChan(key, func() (any, error) { return c.fill(ctx, sh, key) })
	select {
	case r := <-ch:
		if r.Err != nil {
			var zero V
			return zero, r.Err
		}
		return r.Val.(V), nil
	case <-ctx.Done():
		var zero V
		return zero, ctx.Err()
	}
}

// fill runs the loader for the singleflight leader and stores the result.
func (c *Cache[V]) fill(ctx context.Context, sh *shard[V], key string) (v any, err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("ttlcache: load %q panicked: %v", key, r)
		}
	}()
	sh.mu.Lock()
	// A caller that saw the entry expired may become leader just after the
	// previous leader stored a fresh value: use it instead of loading again.
	if n, ok := sh.m[key]; ok && c.o.Now().Before(n.fresh) {
		v := n.val
		sh.mu.Unlock()
		return v, nil
	}
	epoch := sh.epoch
	sh.mu.Unlock()
	at := c.o.Now()
	lctx, cancel := detach(ctx)
	defer cancel()
	val, err := c.o.Load(lctx, key)
	if err != nil {
		return nil, err
	}
	if c.o.Keep == nil || c.o.Keep(val) {
		c.store(sh, key, val, at, epoch)
	}
	return val, nil
}

func detach(ctx context.Context) (context.Context, context.CancelFunc) {
	d := context.WithoutCancel(ctx)
	if dl, ok := ctx.Deadline(); ok {
		return context.WithDeadline(d, dl)
	}
	return d, func() {}
}

func (c *Cache[V]) store(sh *shard[V], key string, val V, at time.Time, epoch uint64) {
	skipped, evicted := false, false
	sh.mu.Lock()
	// Invalidated while loading: the value may predate the change.
	if sh.epoch == epoch {
		skipped, evicted = c.put(sh, key, val, at)
	}
	sh.mu.Unlock()
	c.notify(skipped, evicted)
}

func (c *Cache[V]) notify(skipped, evicted bool) {
	if skipped && c.o.OnSkip != nil {
		c.o.OnSkip()
	}
	if evicted && c.o.OnEvict != nil {
		c.o.OnEvict()
	}
}

// put stores under sh.mu.
func (c *Cache[V]) put(sh *shard[V], key string, val V, at time.Time) (skipped, evicted bool) {
	if n, ok := sh.m[key]; ok {
		n.val, n.at, n.fresh = val, at, at.Add(c.o.TTL)
		sh.unlink(n)
		sh.pushBack(n)
		return false, false
	}
	for h := sh.head; h != nil && at.Sub(h.at) >= c.keep; h = sh.head {
		sh.remove(h)
	}
	if sh.limit > 0 && len(sh.m) >= sh.limit {
		if c.o.Admit != nil && !c.o.Admit(val) {
			return true, false
		}
		sh.remove(sh.head)
		evicted = true
	}
	n := &node[V]{key: key, val: val, at: at, fresh: at.Add(c.o.TTL)}
	sh.m[key] = n
	sh.pushBack(n)
	return false, evicted
}

// Set stores v as freshly loaded now.
func (c *Cache[V]) Set(key string, v V) {
	sh := c.shard(key)
	sh.mu.Lock()
	skipped, evicted := c.put(sh, key, v, c.o.Now())
	sh.mu.Unlock()
	c.notify(skipped, evicted)
}

// Update replaces a cached value with fn(value) without changing its age;
// it does nothing when key is not cached.
func (c *Cache[V]) Update(key string, fn func(V) V) {
	sh := c.shard(key)
	sh.mu.Lock()
	if n, ok := sh.m[key]; ok {
		n.val = fn(n.val)
	}
	sh.mu.Unlock()
}

// Delete drops key; a load of it already running will not store its result
// and later callers do not join it.
func (c *Cache[V]) Delete(key string) {
	sh := c.shard(key)
	sh.mu.Lock()
	if n, ok := sh.m[key]; ok {
		sh.remove(n)
	}
	sh.epoch++
	sh.mu.Unlock()
	c.group.Load().Forget(key)
}

// Clear drops every entry, with the same guarantees as Delete.
func (c *Cache[V]) Clear() {
	c.group.Store(new(singleflight.Group))
	for i := range c.shards {
		sh := &c.shards[i]
		sh.mu.Lock()
		sh.m = map[string]*node[V]{}
		sh.head, sh.tail = nil, nil
		sh.epoch++
		sh.mu.Unlock()
	}
}

// Len is the number of cached entries, expired ones included.
func (c *Cache[V]) Len() int {
	n := 0
	for i := range c.shards {
		sh := &c.shards[i]
		sh.mu.Lock()
		n += len(sh.m)
		sh.mu.Unlock()
	}
	return n
}

// Peek returns the cached value whatever its age, without loading.
func (c *Cache[V]) Peek(key string) (V, bool) {
	sh := c.shard(key)
	sh.mu.Lock()
	defer sh.mu.Unlock()
	if n, ok := sh.m[key]; ok {
		return n.val, true
	}
	var zero V
	return zero, false
}

func (sh *shard[V]) pushBack(n *node[V]) {
	n.prev, n.next = sh.tail, nil
	if sh.tail != nil {
		sh.tail.next = n
	} else {
		sh.head = n
	}
	sh.tail = n
}

func (sh *shard[V]) unlink(n *node[V]) {
	if n.prev != nil {
		n.prev.next = n.next
	} else {
		sh.head = n.next
	}
	if n.next != nil {
		n.next.prev = n.prev
	} else {
		sh.tail = n.prev
	}
	n.prev, n.next = nil, nil
}

func (sh *shard[V]) remove(n *node[V]) {
	sh.unlink(n)
	delete(sh.m, n.key)
}
