package collector

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestPlanCacheReplayAlways(t *testing.T) {
	now := time.Unix(0, 0)
	c := newPlanCache(time.Minute, func() time.Time { return now },
		func(context.Context, string) (string, error) { return "test-s", nil }, planLimits) // a signals-only plan
	c.replayAlways = func(_ context.Context, tenant string) bool { return tenant == "shared01" }
	if c.get(context.Background(), "cust0001").RUM.Replay {
		t.Fatal("a customer on a signals-only plan must not store recordings")
	}
	if !c.get(context.Background(), "shared01").RUM.Replay {
		t.Fatal("the shared account keeps its recordings")
	}
	if !c.get(context.Background(), "shared01").RUM.Replay {
		t.Fatal("the cached entry keeps the override")
	}
	c.replayAlways = nil
	c.c.Clear()
	if c.get(context.Background(), "shared01").RUM.Replay {
		t.Fatal("without the override the plan decides")
	}
}

func TestPlanCacheStaleBeatsDefault(t *testing.T) {
	now := time.Unix(0, 0)
	id, fail := "pro", false
	c := newPlanCache(time.Second, func() time.Time { return now }, func(context.Context, string) (string, error) {
		if fail {
			return "", errors.New("db down")
		}
		return id, nil
	}, planLimits)
	ctx := context.Background()
	if p := c.get(ctx, "cust0001"); p.ID != "pro" {
		t.Fatal(p.ID)
	}
	now = now.Add(time.Hour)
	fail = true
	if p := c.get(ctx, "cust0001"); p.ID != "pro" {
		t.Fatalf("a failed lookup keeps the known plan, however old: %s", p.ID)
	}
	fail, id = false, "no-such-plan"
	if p := c.get(ctx, "cust0001"); p.ID != "pro" {
		t.Fatalf("an unknown plan id keeps the known plan: %s", p.ID)
	}
	if p := c.get(ctx, "cust0002"); p.ID != defaultPlan {
		t.Fatalf("nothing known: the default plan: %s", p.ID)
	}
}

// TestPlanCacheStampede: many batches of one tenant arriving as its entry
// expires cause one plan lookup.
func TestPlanCacheStampede(t *testing.T) {
	var clock atomic.Int64
	var calls atomic.Int64
	c := newPlanCache(time.Second, func() time.Time { return time.Unix(clock.Load(), 0) },
		func(context.Context, string) (string, error) {
			calls.Add(1)
			time.Sleep(20 * time.Millisecond)
			return "pro", nil
		}, planLimits)
	ctx := context.Background()
	c.get(ctx, "cust0001")
	clock.Add(10)
	var wg sync.WaitGroup
	for range 100 {
		wg.Go(func() { c.get(ctx, "cust0001") })
	}
	wg.Wait()
	if n := calls.Load(); n != 2 {
		t.Fatalf("%d lookups for one expiry, want 1", n-1)
	}
}
