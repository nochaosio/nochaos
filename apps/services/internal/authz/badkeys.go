package authz

import (
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"
)

// badKeys limits, per client address, the requests whose token is missing
// or unknown (401). Guessing keys is otherwise free for the sender and each
// guess costs a Redis lookup. Valid keys are never limited by it: once an
// address is over its allowance, its requests are answered from the local
// cache only, where the keys that ingest already are, and a token the cache
// does not know gets 429 without reaching Redis.
type badKeys struct {
	perMinute float64
	max       int

	mu      sync.Mutex
	buckets map[netip.Addr]*bucket
}

// newBadKeys allows perMinute failed lookups per address (bursts of the
// same size); 0 turns the limit off. At most max addresses are tracked: past
// that the table starts over, so a flood from many addresses costs bounded
// memory.
func newBadKeys(perMinute, max int) *badKeys {
	if perMinute <= 0 {
		return nil
	}
	if max <= 0 {
		max = 100_000
	}
	return &badKeys{perMinute: float64(perMinute), max: max, buckets: map[netip.Addr]*bucket{}}
}

// refill brings the bucket of ip up to now; the caller holds mu.
func (b *badKeys) refill(ip netip.Addr, now time.Time) *bucket {
	k, ok := b.buckets[ip]
	if !ok {
		if len(b.buckets) >= b.max {
			b.buckets = map[netip.Addr]*bucket{}
		}
		k = &bucket{tokens: b.perMinute, last: now}
		b.buckets[ip] = k
	}
	k.tokens = min(b.perMinute, k.tokens+now.Sub(k.last).Minutes()*b.perMinute)
	k.last = now
	return k
}

// blocked reports whether ip has used up its allowance of failures.
func (b *badKeys) blocked(ip netip.Addr, now time.Time) bool {
	if b == nil || !ip.IsValid() {
		return false
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.refill(ip, now).tokens < 1
}

// fail records a failed lookup from ip.
func (b *badKeys) fail(ip netip.Addr, now time.Time) {
	if b == nil || !ip.IsValid() {
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if k := b.refill(ip, now); k.tokens >= 1 {
		k.tokens--
	}
}

// clientAddr is the address of the client: the entry of X-Forwarded-For
// hops positions from the right, as the API reads it (CLIENT_IP_XFF_HOPS,
// docs/security.md). Envoy appends the peer it accepted the connection from
// (use_remote_address), so with hops 1 that is the last entry and a client
// cannot forge it. Without the header (a direct call) the limit does not apply.
func clientAddr(r *http.Request, hops int) netip.Addr {
	if hops < 1 {
		hops = 1
	}
	var parts []string
	for _, v := range r.Header.Values("X-Forwarded-For") {
		parts = append(parts, strings.Split(v, ",")...)
	}
	if len(parts) < hops {
		return netip.Addr{}
	}
	ip, err := netip.ParseAddr(strings.TrimSpace(parts[len(parts)-hops]))
	if err != nil {
		return netip.Addr{}
	}
	ip = ip.Unmap()
	if ip.Is6() {
		// One IPv6 client usually holds a whole /64.
		ip = netip.PrefixFrom(ip, 64).Masked().Addr()
	}
	return ip
}
