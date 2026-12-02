package ttlcache

import (
	"context"
	"strconv"
	"testing"
	"time"
)

func benchCache(b *testing.B, maxEntries int) *Cache[string] {
	b.Helper()
	return New(Options[string]{TTL: time.Hour, MaxEntries: maxEntries,
		Load: func(_ context.Context, k string) (string, error) { return k, nil }})
}

func BenchmarkGetHit(b *testing.B) {
	for _, max := range []int{1000, 100_000} {
		b.Run("max="+strconv.Itoa(max), func(b *testing.B) {
			c := benchCache(b, max)
			ctx := context.Background()
			key := "oop:token:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
			_, _ = c.Get(ctx, key)
			b.ReportAllocs()
			for b.Loop() {
				_, _ = c.Get(ctx, key)
			}
		})
	}
}

func BenchmarkGetHitParallel(b *testing.B) {
	for _, max := range []int{1000, 100_000} {
		b.Run("max="+strconv.Itoa(max), func(b *testing.B) {
			c := benchCache(b, max)
			ctx := context.Background()
			const n = 1024
			ks := make([]string, n)
			for i := range ks {
				ks[i] = "oop:tenant:t" + strconv.Itoa(i) + ":status"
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
		})
	}
}

// BenchmarkSetFull inserts new keys into a full cache: eviction cost.
func BenchmarkSetFull(b *testing.B) {
	c := benchCache(b, 100_000)
	for i := range 100_000 {
		c.Set("seed"+strconv.Itoa(i), "")
	}
	ks := make([]string, 4096)
	for i := range ks {
		ks[i] = "k" + strconv.Itoa(i)
	}
	i := 0
	b.ReportAllocs()
	for b.Loop() {
		i++
		c.Set(ks[i%len(ks)], "v")
	}
}
