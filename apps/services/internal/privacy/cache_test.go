package privacy

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestCache(t *testing.T) {
	now := time.Unix(1000, 0)
	calls := 0
	var fail bool
	policy := []byte(`{"rules":[{"name":"email","detector":"email","action":"mask","enabled":true}]}`)
	c := NewCache(func(_ context.Context, tenant string) ([]byte, error) {
		calls++
		if fail {
			return nil, errors.New("redis down")
		}
		if tenant == "none" {
			return nil, nil
		}
		return policy, nil
	})
	c.Now = func() time.Time { return now }
	ctx := context.Background()

	m, err := c.Get(ctx, "a")
	if err != nil || m == nil || !m.Active() {
		t.Fatalf("m=%v err=%v", m, err)
	}
	c.Get(ctx, "a")
	if calls != 1 {
		t.Fatalf("cached within TTL: calls=%d", calls)
	}
	if m, err := c.Get(ctx, "none"); m != nil || err != nil {
		t.Fatal("no policy is a nil masker")
	}

	// Source down: a loaded policy keeps applying while not too stale.
	fail = true
	now = now.Add(time.Minute)
	if m, err := c.Get(ctx, "a"); err != nil || m == nil {
		t.Fatalf("stale policy must be used: %v", err)
	}
	now = now.Add(time.Hour)
	if _, err := c.Get(ctx, "a"); err == nil {
		t.Fatal("too stale: must fail so data is retried, not stored unmasked")
	}
	if _, err := c.Get(ctx, "never-loaded"); err == nil {
		t.Fatal("unknown policy with the source down must fail")
	}

	// Invalidate reloads immediately.
	fail = false
	before := calls
	c.Get(ctx, "a")
	c.Invalidate("a")
	c.Get(ctx, "a")
	if calls != before+2 {
		t.Fatalf("invalidate must reload: %d", calls-before)
	}
}

// TestCacheStampede: readers piling on an expired policy fetch and compile
// it once.
func TestCacheStampede(t *testing.T) {
	var clock, calls atomic.Int64
	policy := []byte(`{"rules":[{"name":"s","detector":"custom","pattern":"secret-[0-9]+","action":"mask","enabled":true}]}`)
	c := NewCache(func(context.Context, string) ([]byte, error) {
		calls.Add(1)
		time.Sleep(20 * time.Millisecond)
		return policy, nil
	})
	c.Now = func() time.Time { return time.Unix(clock.Load(), 0) }
	ctx := context.Background()
	first, _ := c.Get(ctx, "a")
	clock.Add(60)
	var wg sync.WaitGroup
	got := make([]*Masker, 64)
	for i := range got {
		wg.Go(func() { got[i], _ = c.Get(ctx, "a") })
	}
	wg.Wait()
	if n := calls.Load(); n != 2 {
		t.Fatalf("%d loads for one expiry, want 1", n-1)
	}
	for _, m := range got {
		if m == nil || m == first || m != got[0] {
			t.Fatal("every reader gets the one masker compiled by the refresh")
		}
	}
}
