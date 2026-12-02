package privacy

import (
	"context"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

var benchPolicy = []byte(`{"rules":[{"name":"email","detector":"email","action":"mask","enabled":true},{"name":"cc","detector":"credit_card","action":"mask","enabled":true},{"name":"secret","detector":"custom","pattern":"secret-[0-9]{4,}","action":"mask","enabled":true}]}`)

func BenchmarkPrivacyGetHit(b *testing.B) {
	c := NewCache(func(context.Context, string) ([]byte, error) { return benchPolicy, nil })
	ctx := context.Background()
	if m, err := c.Get(ctx, "a"); m == nil || err != nil {
		b.Fatal(err)
	}
	b.ReportAllocs()
	for b.Loop() {
		if m, err := c.Get(ctx, "a"); m == nil || err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkPrivacyGetParallel(b *testing.B) {
	c := NewCache(func(context.Context, string) ([]byte, error) { return benchPolicy, nil })
	ctx := context.Background()
	const n = 256
	ks := make([]string, n)
	for i := range ks {
		ks[i] = "t" + strconv.Itoa(i)
		_, _ = c.Get(ctx, ks[i])
	}
	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		i := 0
		for pb.Next() {
			i++
			_, _ = c.Get(ctx, ks[i%n])
		}
	})
}

// BenchmarkPrivacyRefreshParallel: per op the tenant's policy expires and
// 64 requests read it at once while the fetch (Redis) takes 100 us;
// reports how many times the policy was fetched and compiled per expiry.
func BenchmarkPrivacyRefreshParallel(b *testing.B) {
	const readers = 64
	var loads, clock atomic.Int64
	c := NewCache(func(context.Context, string) ([]byte, error) {
		loads.Add(1)
		time.Sleep(100 * time.Microsecond)
		return benchPolicy, nil
	})
	c.Now = func() time.Time { return time.Unix(0, clock.Load()) }
	ttl := int64(c.TTL)
	ctx := context.Background()
	if _, err := c.Get(ctx, "a"); err != nil {
		b.Fatal(err)
	}
	loads.Store(0)
	n := 0
	b.ReportAllocs()
	for b.Loop() {
		n++
		clock.Add(ttl)
		var wg sync.WaitGroup
		for range readers {
			wg.Go(func() { _, _ = c.Get(ctx, "a") })
		}
		wg.Wait()
	}
	b.ReportMetric(float64(loads.Load())/float64(n), "loads/expiry")
}
