package collector

import (
	"context"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func BenchmarkPlanCacheHit(b *testing.B) {
	c := benchPlanCache(func(context.Context, string) (string, error) { return "pro", nil })
	ctx := context.Background()
	planGet(c, ctx, "cust0001")
	b.ReportAllocs()
	for b.Loop() {
		if p := planGet(c, ctx, "cust0001"); p.ID != "pro" {
			b.Fatal(p.ID)
		}
	}
}

func BenchmarkPlanCacheParallel(b *testing.B) {
	c := benchPlanCache(func(context.Context, string) (string, error) { return "pro", nil })
	ctx := context.Background()
	const n = 256
	ks := make([]string, n)
	for i := range ks {
		ks[i] = "cust" + strconv.Itoa(1000+i)
		planGet(c, ctx, ks[i])
	}
	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		i := 0
		for pb.Next() {
			i++
			planGet(c, ctx, ks[i%n])
		}
	})
}

// BenchmarkPlanCacheRefreshParallel: per op the tenant's entry expires and
// 64 batches read it at once while the lookup (PostgreSQL) takes 200 us;
// reports lookups per expiry.
func BenchmarkPlanCacheRefreshParallel(b *testing.B) {
	const readers = 64
	var calls, clock atomic.Int64
	c := benchPlanCache(func(context.Context, string) (string, error) {
		calls.Add(1)
		time.Sleep(200 * time.Microsecond)
		return "pro", nil
	})
	benchClock(c, func() time.Time { return time.Unix(clock.Load(), 0) })
	ctx := context.Background()
	planGet(c, ctx, "cust0001")
	calls.Store(0)
	n := 0
	b.ReportAllocs()
	for b.Loop() {
		n++
		clock.Add(10) // past the 10 s TTL
		var wg sync.WaitGroup
		for range readers {
			wg.Go(func() { planGet(c, ctx, "cust0001") })
		}
		wg.Wait()
	}
	b.ReportMetric(float64(calls.Load())/float64(n), "lookups/expiry")
}
