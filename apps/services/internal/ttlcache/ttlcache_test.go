package ttlcache

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
func (c *clock) add(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

func TestFreshStaleAndErrors(t *testing.T) {
	clk := &clock{t: time.Unix(1000, 0)}
	var calls atomic.Int64
	var fail atomic.Bool
	c := New(Options[string]{TTL: 5 * time.Second, Stale: time.Minute, Now: clk.now,
		Load: func(_ context.Context, k string) (string, error) {
			calls.Add(1)
			if fail.Load() {
				return "", errors.New("down")
			}
			return "v-" + k, nil
		}})
	ctx := context.Background()
	if v, err := c.Get(ctx, "a"); v != "v-a" || err != nil {
		t.Fatal(v, err)
	}
	c.Get(ctx, "a")
	if calls.Load() != 1 {
		t.Fatalf("fresh hit must not load: %d", calls.Load())
	}
	clk.add(5 * time.Second) // age == TTL: reload
	c.Get(ctx, "a")
	if calls.Load() != 2 {
		t.Fatalf("expired must reload: %d", calls.Load())
	}
	fail.Store(true)
	clk.add(30 * time.Second)
	if v, err := c.Get(ctx, "a"); v != "v-a" || err != nil {
		t.Fatalf("stale within the window: %q %v", v, err)
	}
	clk.add(30 * time.Second) // age == Stale
	if _, err := c.Get(ctx, "a"); err == nil {
		t.Fatal("too stale must fail")
	}
	if _, err := c.Get(ctx, "never"); err == nil {
		t.Fatal("unknown key with the source down must fail")
	}
	if c.Len() != 1 {
		t.Fatalf("errors are never cached: %d", c.Len())
	}
}

func TestNoStaleByDefault(t *testing.T) {
	clk := &clock{t: time.Unix(1000, 0)}
	var fail bool
	c := New(Options[int]{TTL: time.Second, Now: clk.now, Load: func(context.Context, string) (int, error) {
		if fail {
			return 0, errors.New("down")
		}
		return 1, nil
	}})
	c.Get(context.Background(), "a")
	fail = true
	clk.add(time.Second)
	if _, err := c.Get(context.Background(), "a"); err == nil {
		t.Fatal("Stale 0 never serves an expired value")
	}
}

func TestKeep(t *testing.T) {
	var calls int
	c := New(Options[bool]{TTL: time.Minute, Keep: func(v bool) bool { return v },
		Load: func(_ context.Context, k string) (bool, error) { calls++; return k == "yes", nil }})
	for range 3 {
		c.Get(context.Background(), "yes")
		c.Get(context.Background(), "no")
	}
	if calls != 4 {
		t.Fatalf("only kept values are cached: %d loads", calls)
	}
}

func TestBoundedEviction(t *testing.T) {
	clk := &clock{t: time.Unix(1000, 0)}
	var skipped, evicted int
	c := New(Options[string]{TTL: 5 * time.Second, Stale: time.Minute, MaxEntries: 3, Now: clk.now,
		Admit: func(v string) bool { return v != "" }, OnSkip: func() { skipped++ }, OnEvict: func() { evicted++ },
		Load: func(context.Context, string) (string, error) { return "", nil }})
	for _, k := range []string{"a", "b", "c", "d"} {
		c.Set(k, "")
	}
	if c.Len() != 3 || skipped != 1 {
		t.Fatalf("misses beyond the bound are not cached: len=%d skipped=%d", c.Len(), skipped)
	}
	c.Set("valid", "tenant")
	if c.Len() != 3 || evicted != 1 {
		t.Fatalf("a real value evicts the oldest: len=%d evicted=%d", c.Len(), evicted)
	}
	if _, ok := c.Peek("a"); ok {
		t.Fatal("the oldest entry goes first")
	}
	if v, ok := c.Peek("valid"); !ok || v != "tenant" {
		t.Fatal("valid entry stored")
	}
	clk.add(2 * time.Minute)
	c.Set("z", "t2")
	if c.Len() != 1 {
		t.Fatalf("expired entries are dropped first: %d", c.Len())
	}
}

func TestShardedBound(t *testing.T) {
	c := New(Options[int]{TTL: time.Minute, MaxEntries: 100_000, Load: func(context.Context, string) (int, error) { return 0, nil }})
	if len(c.shards) != maxShards {
		t.Fatalf("shards: %d", len(c.shards))
	}
	for i := range 300_000 {
		c.Set(strconv.Itoa(i), i)
	}
	if n := c.Len(); n > 100_000 {
		t.Fatalf("bound exceeded: %d", n)
	}
}

func TestUpdateKeepsAge(t *testing.T) {
	clk := &clock{t: time.Unix(1000, 0)}
	var calls int
	c := New(Options[int]{TTL: 10 * time.Second, Now: clk.now, Load: func(context.Context, string) (int, error) { calls++; return 100, nil }})
	c.Update("a", func(v int) int { return v + 1 })
	if _, ok := c.Peek("a"); ok {
		t.Fatal("Update does not create entries")
	}
	c.Get(context.Background(), "a")
	clk.add(9 * time.Second)
	c.Update("a", func(v int) int { return v + 5 })
	if v, _ := c.Get(context.Background(), "a"); v != 105 || calls != 1 {
		t.Fatalf("v=%d calls=%d", v, calls)
	}
	clk.add(time.Second)
	if v, _ := c.Get(context.Background(), "a"); v != 100 || calls != 2 {
		t.Fatalf("Update must not extend the TTL: v=%d calls=%d", v, calls)
	}
}

// TestStampede: N goroutines on an expired key cause one load.
func TestStampede(t *testing.T) {
	clk := &clock{t: time.Unix(1000, 0)}
	var calls atomic.Int64
	release := make(chan struct{})
	c := New(Options[string]{TTL: time.Second, Now: clk.now, Load: func(context.Context, string) (string, error) {
		if calls.Add(1) > 1 {
			<-release
		}
		return "v", nil
	}})
	c.Get(context.Background(), "k")
	clk.add(time.Hour)
	const n = 200
	var wg sync.WaitGroup
	var started sync.WaitGroup
	started.Add(n)
	errs := make(chan error, n)
	for range n {
		wg.Go(func() {
			started.Done()
			v, err := c.Get(context.Background(), "k")
			if err != nil || v != "v" {
				errs <- errors.New("bad result")
			}
		})
	}
	started.Wait()
	time.Sleep(50 * time.Millisecond) // let every goroutine reach the loader
	close(release)
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}
	if got := calls.Load(); got != 2 {
		t.Fatalf("expired key loaded %d times by %d goroutines, want 1", got-1, n)
	}
}

func TestCallerCancelDoesNotFailOthers(t *testing.T) {
	release := make(chan struct{})
	c := New(Options[string]{TTL: time.Second, Load: func(ctx context.Context, _ string) (string, error) {
		<-release
		return "v", ctx.Err()
	}})
	ctx, cancel := context.WithCancel(context.Background())
	first := make(chan error, 1)
	go func() { _, err := c.Get(ctx, "k"); first <- err }()
	time.Sleep(20 * time.Millisecond)
	second := make(chan string, 1)
	go func() { v, _ := c.Get(context.Background(), "k"); second <- v }()
	time.Sleep(20 * time.Millisecond)
	cancel()
	if err := <-first; !errors.Is(err, context.Canceled) {
		t.Fatalf("the cancelled caller returns its own error: %v", err)
	}
	close(release)
	if v := <-second; v != "v" {
		t.Fatalf("the shared load survives one caller leaving: %q", v)
	}
}

func TestDeleteDuringLoadDoesNotStore(t *testing.T) {
	inLoad := make(chan struct{})
	release := make(chan struct{})
	var calls atomic.Int64
	c := New(Options[string]{TTL: time.Minute, Load: func(context.Context, string) (string, error) {
		if calls.Add(1) == 1 {
			close(inLoad)
			<-release
			return "old", nil
		}
		return "new", nil
	}})
	done := make(chan string)
	go func() { v, _ := c.Get(context.Background(), "k"); done <- v }()
	<-inLoad
	c.Delete("k")
	if v, _ := c.Get(context.Background(), "k"); v != "new" {
		t.Fatalf("a caller after Delete must not join the old load: %q", v)
	}
	close(release)
	<-done
	if v, _ := c.Get(context.Background(), "k"); v != "new" {
		t.Fatalf("the load that raced the Delete must not overwrite: %q", v)
	}
	c.Clear()
	if c.Len() != 0 {
		t.Fatal("clear")
	}
}

func TestPanicIsAnError(t *testing.T) {
	c := New(Options[int]{TTL: time.Second, Load: func(context.Context, string) (int, error) { panic("boom") }})
	if _, err := c.Get(context.Background(), "k"); err == nil {
		t.Fatal("panic must surface as an error")
	}
}

func TestSpreadBalancesShards(t *testing.T) {
	sets := map[string]func(i int) string{
		"status": func(i int) string { return fmt.Sprintf("oop:tenant:cust%04d:status", i) },
		"quota":  func(i int) string { return fmt.Sprintf("oop:quota:t%07d:traces", i) },
		"token": func(i int) string {
			sum := sha256.Sum256([]byte(strconv.Itoa(i)))
			return "oop:token:" + hex.EncodeToString(sum[:])
		},
		"short": strconv.Itoa,
	}
	const n, shards = 32_000, 32
	for name, key := range sets {
		var count [shards]int
		for i := range n {
			count[spread(0x1234, key(i))>>59]++
		}
		for s, c := range count {
			if c < n/shards/2 || c > n/shards*3/2 {
				t.Errorf("%s: shard %d holds %d of %d", name, s, c, n)
			}
		}
	}
}
