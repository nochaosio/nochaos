package collector

import (
	"context"
	"errors"
	"time"

	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

// The benchmarks call the cache through these, so the same benchmark file
// measures the implementation before ttlcache (with its own shim) and now.

func benchPlanCache(lookup func(context.Context, string) (string, error)) *planCache {
	return newPlanCache(10*time.Second, time.Now, lookup, planLimits)
}

func planGet(c *planCache, ctx context.Context, tenant string) entitlement { return c.get(ctx, tenant) }

// defaultPlan is the plan an account without one gets (the cloud's catalog
// default; an edition may supply its own catalog).
const defaultPlan = "starter"

// testPlanLimits stands in for the cloud's entitlements per plan, which the
// plan cache tests exercise: plans on offer record sessions, the hidden
// test plan stores only the signals, an unknown plan is an error.
type testPlanLimits map[string]edition.Quota

func (l testPlanLimits) Quota(_ context.Context, a edition.Account) (edition.Quota, error) {
	id := a.Plan
	if id == "" {
		id = defaultPlan
	}
	q, ok := l[id]
	if !ok {
		return edition.Quota{}, errors.New("unknown plan")
	}
	return q, nil
}

func planQuota(id string, replay bool) edition.Quota {
	return edition.Quota{Commercial: true, Plan: id, RUM: edition.RUM{Replay: replay, MaxSessionBytes: 16 << 20, MaxSessionHours: 4},
		StorageBytes: map[edition.Signal]int64{edition.Sessions: sessionsBytes}, RetentionDays: map[edition.Signal]int{edition.Sessions: 7}}
}

// sessionsBytes is the recordings allowance of every test plan.
const sessionsBytes = 1 << 30

var planLimits = testPlanLimits{"starter": planQuota("starter", true), "pro": planQuota("pro", true), "test-s": planQuota("test-s", false)}

func benchClock(c *planCache, now func() time.Time) { c.now = now }
