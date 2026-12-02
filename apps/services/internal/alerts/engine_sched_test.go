package alerts

import (
	"context"
	"io"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func view(id, tenant string, last *time.Time) View {
	r := base()
	r.ID, r.TenantID, r.ForS = id, tenant, 0
	v := View{Rule: r}
	if last != nil {
		v.Status = &Status{State: OK, Since: *last, LastEval: *last}
	}
	return v
}

func ruleIDs(vs []View) string {
	out := make([]string, len(vs))
	for i, v := range vs {
		out[i] = v.ID
	}
	return strings.Join(out, ",")
}

// Tenants take turns, each keeping its own order.
func TestFairOrderInterleavesTenants(t *testing.T) {
	in := []View{view("a1", "a", nil), view("a2", "a", nil), view("a3", "a", nil), view("b1", "b", nil), view("c1", "c", nil), view("b2", "b", nil)}
	if got := ruleIDs(fairOrder(in)); got != "a1,b1,c1,a2,b2,a3" {
		t.Fatalf("order: %s", got)
	}
}

// Never evaluated first, then the least recently evaluated: the tail a
// deadline cut off goes first on the next cycle.
func TestByLastTryPutsStaleRulesFirst(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	old, recent := now.Add(-10*time.Minute), now.Add(-time.Minute)
	e := &Engine{}
	got := ruleIDs(e.byLastTry([]View{view("recent", "a", &recent), view("new", "a", nil), view("old", "a", &old)}))
	if got != "new,old,recent" {
		t.Fatalf("order: %s", got)
	}
	// A rule this engine just tried (but did not save) goes after the others.
	e.tried["old"] = now
	if got := ruleIDs(e.byLastTry([]View{view("recent", "a", &recent), view("old", "a", &old)})); got != "recent,old" {
		t.Fatalf("order after a try: %s", got)
	}
	// Rules that are gone are forgotten.
	e.byLastTry([]View{view("recent", "a", &recent)})
	if _, ok := e.tried["old"]; ok {
		t.Fatal("deleted rule kept in memory")
	}
}

type slowEval struct {
	mu      sync.Mutex
	running map[string]int
	peak    map[string]int
}

func (s *slowEval) Evaluate(_ context.Context, r *Rule) Result {
	s.mu.Lock()
	s.running[r.TenantID]++
	s.peak[r.TenantID] = max(s.peak[r.TenantID], s.running[r.TenantID])
	s.mu.Unlock()
	time.Sleep(10 * time.Millisecond)
	s.mu.Lock()
	s.running[r.TenantID]--
	s.mu.Unlock()
	return Result{Value: 0, HasData: true}
}

// One tenant with many rules cannot take every worker.
func TestTenantConcurrencyCap(t *testing.T) {
	var views []View
	for i := range 40 {
		views = append(views, view("big"+string(rune('a'+i%26))+string(rune('a'+i/26)), "big", nil))
	}
	for i := range 4 {
		views = append(views, view("small"+string(rune('a'+i)), "small", nil))
	}
	ev := &slowEval{running: map[string]int{}, peak: map[string]int{}}
	rules := &fakeRules{saved: map[string]Status{}, views: views}
	e := &Engine{Rules: rules, Eval: ev, Workers: 16, TenantWorkers: 3, Log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	if n, err := e.Cycle(context.Background()); err != nil || n != 44 {
		t.Fatalf("n=%d err=%v", n, err)
	}
	if ev.peak["big"] > 3 || ev.peak["big"] == 0 || ev.peak["small"] == 0 {
		t.Fatalf("peaks: %v", ev.peak)
	}
	if len(rules.saved) != 44 {
		t.Fatalf("saved %d", len(rules.saved))
	}
}

// An evaluation that changes nothing is not written while the stored state
// is recent; a change, or an old stored state, is.
func TestUnchangedStateIsNotRewritten(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	recent, old := now.Add(-time.Minute), now.Add(-10*time.Minute)
	zero := 0.0
	ok := func(id string, at time.Time) View {
		v := view(id, "a", &at)
		v.Status.Value = &zero
		return v
	}
	rules := &fakeRules{saved: map[string]Status{}, views: []View{ok("same", recent), ok("stale", old), ok("breach", recent)}}
	eval := fakeEval{"same": {Value: 0, HasData: true}, "stale": {Value: 0, HasData: true}, "breach": {Value: 0.9, HasData: true}}
	e := &Engine{Rules: rules, Eval: eval, Log: slog.New(slog.NewTextHandler(io.Discard, nil)), Now: func() time.Time { return now }}
	if n, err := e.Cycle(context.Background()); err != nil || n != 3 {
		t.Fatalf("n=%d err=%v", n, err)
	}
	if _, ok := rules.saved["same"]; ok {
		t.Fatal("an unchanged recent state was rewritten")
	}
	if _, ok := rules.saved["stale"]; !ok {
		t.Fatal("an unchanged old state must be refreshed")
	}
	if rules.saved["breach"].State != Firing {
		t.Fatalf("a change must be saved: %+v", rules.saved)
	}
	// StateRefresh < 0 writes every evaluation.
	rules.saved = map[string]Status{}
	e.StateRefresh = -1
	if _, err := e.Cycle(context.Background()); err != nil || len(rules.saved) != 3 {
		t.Fatalf("saved %v err=%v", rules.saved, err)
	}
}

// Enabled is asked tenant by tenant in parallel, each tenant's rules in a
// row, and the kept rules keep their order.
func TestGateAsksTenantsInParallel(t *testing.T) {
	var inflight, peak atomic.Int32
	enabled := func(_ context.Context, tenant string, kind Kind) bool {
		n := inflight.Add(1)
		for {
			p := peak.Load()
			if n <= p || peak.CompareAndSwap(p, n) {
				break
			}
		}
		time.Sleep(5 * time.Millisecond)
		inflight.Add(-1)
		return tenant != "off"
	}
	var views []View
	for _, tn := range []string{"a", "b", "c", "d", "off"} {
		views = append(views, view(tn+"1", tn, nil), view(tn+"2", tn, nil))
	}
	e := &Engine{Enabled: enabled}
	kept := e.gate(context.Background(), views, 8)
	if got := ruleIDs(kept); got != "a1,a2,b1,b2,c1,c2,d1,d2" {
		t.Fatalf("kept: %s", got)
	}
	if peak.Load() < 2 {
		t.Fatalf("tenants were gated one at a time (peak %d)", peak.Load())
	}
}
