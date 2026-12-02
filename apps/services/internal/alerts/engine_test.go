package alerts

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"
)

type fakeRules struct {
	mu    sync.Mutex
	views []View
	saved map[string]Status
	fail  string
}

func (f *fakeRules) Due(context.Context) ([]View, error) { return f.views, nil }
func (f *fakeRules) Save(_ context.Context, r *Rule, _ *Status, next Status) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if r.ID == f.fail {
		return errors.New("db down")
	}
	f.saved[r.ID] = next
	return nil
}

type fakeEval map[string]Result

func (f fakeEval) Evaluate(_ context.Context, r *Rule) Result {
	if r.ID == "boom" {
		panic("bad rule")
	}
	return f[r.ID]
}

func TestEngineCycle(t *testing.T) {
	mk := func(id string, st *Status) View {
		r := base()
		r.ID, r.ForS = id, 0
		return View{Rule: r, Status: st}
	}
	now := time.Unix(1_700_000_000, 0)
	rules := &fakeRules{saved: map[string]Status{}, fail: "dbfail", views: []View{
		mk("breach", nil),
		mk("recover", &Status{State: Firing, Since: now.Add(-time.Hour)}),
		mk("err", nil),
		mk("boom", nil),
		mk("dbfail", nil),
	}}
	eval := fakeEval{
		"breach":  {Value: 0.9, HasData: true},
		"recover": {Value: 0.01, HasData: true},
		"err":     {Err: errors.New("timeout")},
		"dbfail":  {Value: 1, HasData: true},
	}
	var failed int
	e := &Engine{Rules: rules, Eval: eval, Workers: 3, Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Now: func() time.Time { return now }, OnCycle: func(_, f int, _ time.Duration) { failed = f }}
	n, err := e.Cycle(context.Background())
	if err != nil || n != 5 {
		t.Fatalf("n=%d err=%v", n, err)
	}
	if rules.saved["breach"].State != Firing || rules.saved["recover"].State != OK || rules.saved["err"].State != Error {
		t.Fatalf("states: %+v", rules.saved)
	}
	if _, ok := rules.saved["boom"]; ok {
		t.Fatal("a panicking rule must not save state")
	}
	if failed != 3 { // err, boom, dbfail
		t.Fatalf("failed=%d", failed)
	}
}

// Rules of a tenant whose module is off are skipped: no evaluation, no save.
func TestEngineSkipsDisabledModules(t *testing.T) {
	mk := func(id, tenant string, kind Kind) View {
		r := base()
		r.ID, r.TenantID, r.Kind, r.ForS = id, tenant, kind, 0
		return View{Rule: r}
	}
	rules := &fakeRules{saved: map[string]Status{}, views: []View{
		mk("a-apm", "a", KindAPM), mk("a-llm", "a", KindLLM), mk("b-apm", "b", KindAPM),
	}}
	eval := fakeEval{"a-apm": {Value: 0.9, HasData: true}, "a-llm": {Value: 9, HasData: true}, "b-apm": {Value: 0.9, HasData: true}}
	e := &Engine{Rules: rules, Eval: eval, Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Enabled: func(_ context.Context, tenant string, kind Kind) bool { return tenant == "a" && kind == KindAPM }}
	n, err := e.Cycle(context.Background())
	if err != nil || n != 1 {
		t.Fatalf("n=%d err=%v", n, err)
	}
	if _, ok := rules.saved["a-apm"]; !ok || len(rules.saved) != 1 {
		t.Fatalf("saved: %+v", rules.saved)
	}
}
