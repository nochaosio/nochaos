package authz

import (
	"context"
	"strconv"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

func cacheBenchServer(b *testing.B) (*Server, *miniredis.Miniredis) {
	b.Helper()
	mr := miniredis.RunT(b)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr(), MaxRetries: -1})
	b.Cleanup(func() { _ = rdb.Close() })
	s := New(Config{}, rdb, metrics.New())
	clock := time.Unix(1_700_000_000, 0)
	s.now = func() time.Time { return clock }
	return s, mr
}

func BenchmarkAuthzGetHit(b *testing.B) {
	s, mr := cacheBenchServer(b)
	_ = mr.Set("oop:tenant:abcdefgh:status", "active")
	ctx := context.Background()
	_, _ = benchGet(s, ctx, "oop:tenant:abcdefgh:status")
	b.ReportAllocs()
	for b.Loop() {
		if v, _ := benchGet(s, ctx, "oop:tenant:abcdefgh:status"); v != "active" {
			b.Fatal(v)
		}
	}
}

// BenchmarkAuthzGetMiss: every lookup is a new key (a flood of random
// tokens) against a cache already holding MaxEntries live entries.
func BenchmarkAuthzGetMiss(b *testing.B) {
	s, _ := cacheBenchServer(b)
	ctx := context.Background()
	now := s.now()
	for i := range s.cfg.MaxEntries {
		benchSeed(s, "seed:"+strconv.Itoa(i), "", now)
	}
	i := 0
	b.ReportAllocs()
	for b.Loop() {
		i++
		_, _ = benchGet(s, ctx, "oop:token:miss"+strconv.Itoa(i))
	}
}

func BenchmarkAuthzGetParallel(b *testing.B) {
	s, mr := cacheBenchServer(b)
	ctx := context.Background()
	const n = 1024
	ks := make([]string, n)
	for i := range ks {
		ks[i] = "oop:tenant:t" + strconv.Itoa(i) + ":status"
		_ = mr.Set(ks[i], "active")
		_, _ = benchGet(s, ctx, ks[i])
	}
	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		i := 0
		for pb.Next() {
			i++
			if v, _ := benchGet(s, ctx, ks[i%n]); v != "active" {
				b.Error(v)
				return
			}
		}
	})
}
