package authz

import (
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

func TestCacheIsBounded(t *testing.T) {
	m := metrics.New()
	s := New(Config{MaxEntries: 3, StaleFor: time.Minute}, nil, m)
	now := time.Unix(1000, 0)
	s.now = func() time.Time { return now }
	for _, k := range []string{"a", "b", "c"} {
		s.vals.Set(k, "") // misses (random tokens)
	}
	s.vals.Set("d", "")
	if s.vals.Len() != 3 {
		t.Fatalf("misses beyond the bound must not be cached: %d", s.vals.Len())
	}
	s.vals.Set("valid", "tenant")
	if v, ok := s.vals.Peek("valid"); s.vals.Len() != 3 || !ok || v != "tenant" {
		t.Fatalf("a full cache evicts the oldest entry to make room for real ones: %d", s.vals.Len())
	}
	if _, ok := s.vals.Peek("a"); ok {
		t.Fatal("the oldest entry is the one evicted")
	}
	now = now.Add(2 * time.Minute) // everything above is expired now
	s.vals.Set("z", "t2")
	if s.vals.Len() != 1 {
		t.Fatalf("expired entries are swept first: %d", s.vals.Len())
	}
}
