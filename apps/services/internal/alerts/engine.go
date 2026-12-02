package alerts

import (
	"context"
	"log/slog"
	"slices"
	"sync"
	"time"
)

type ruleSource interface {
	Due(ctx context.Context) ([]View, error)
	Save(ctx context.Context, r *Rule, prev *Status, next Status) error
}

type evaluator interface {
	Evaluate(ctx context.Context, r *Rule) Result
}

// Engine evaluates every due rule once per cycle with a bounded worker pool.
// A slow or failing tenant backend only affects that tenant's rules:
//   - rules run least recently evaluated first, so the rules a cycle's
//     deadline cut off go first on the next one instead of always the same
//     tail being skipped;
//   - tenants take turns (one rule of each in round), and at most
//     TenantWorkers rules of one tenant run at once, so a tenant with many
//     slow rules cannot take every worker.
type Engine struct {
	Rules   ruleSource
	Eval    evaluator
	Workers int
	// TenantWorkers caps the rules of one tenant evaluated at once
	// (default 4).
	TenantWorkers int
	// StateRefresh: an evaluation that changes nothing (same state, value,
	// message, no notification) is not written until the stored one is
	// this old (default 5 minutes; negative writes every evaluation). Most
	// rules sit unchanged in ok; this spares one upsert per rule per cycle.
	StateRefresh time.Duration
	Log          *slog.Logger
	Now          func() time.Time
	// OnCycle observes each cycle (metrics); optional.
	OnCycle func(evaluated, failed int, took time.Duration)
	// Enabled reports whether a tenant's rules of a kind run at all (the
	// alerts module and the module the kind reads, cmd/alerter). A rule it
	// refuses is neither evaluated nor notified and keeps its last state.
	// It is asked for the tenants in parallel, each tenant's rules in a row
	// (so a per-tenant cache loads once). Nil: every rule runs.
	Enabled func(ctx context.Context, tenant string, kind Kind) bool

	mu sync.Mutex
	// tried is when this engine last started each rule: an unchanged
	// evaluation is not saved (StateRefresh), so the stored last_eval alone
	// would put it back at the head of the queue.
	tried map[string]time.Time
}

const defaultStateRefresh = 5 * time.Minute

// Cycle evaluates all due rules and returns how many were evaluated.
func (e *Engine) Cycle(ctx context.Context) (int, error) {
	start := time.Now()
	rules, err := e.Rules.Due(ctx)
	if err != nil {
		return 0, err
	}
	workers := e.Workers
	if workers <= 0 {
		workers = 8
	}
	if e.Enabled != nil {
		rules = e.gate(ctx, rules, workers)
	}
	rules = fairOrder(e.byLastTry(rules))
	tenantCap := e.TenantWorkers
	if tenantCap <= 0 {
		tenantCap = 4
	}
	slots := map[string]chan struct{}{}
	for _, v := range rules {
		if slots[v.TenantID] == nil {
			slots[v.TenantID] = make(chan struct{}, tenantCap)
		}
	}
	jobs := make(chan *View)
	var mu sync.Mutex
	failed := 0
	var wg sync.WaitGroup
	for range min(workers, max(1, len(rules))) {
		wg.Go(func() {
			for v := range jobs {
				slot, acquired := slots[v.TenantID], false
				select {
				case slot <- struct{}{}:
					acquired = true
				case <-ctx.Done():
				}
				ok := acquired && e.one(ctx, v)
				if acquired {
					<-slot
				}
				if !ok {
					mu.Lock()
					failed++
					mu.Unlock()
				}
			}
		})
	}
	for i := range rules {
		select {
		case jobs <- &rules[i]:
		case <-ctx.Done():
		}
	}
	close(jobs)
	wg.Wait()
	if e.OnCycle != nil {
		e.OnCycle(len(rules), failed, time.Since(start))
	}
	return len(rules), ctx.Err()
}

// gate keeps the rules Enabled allows, asking for up to workers tenants at
// once, and keeps their order.
func (e *Engine) gate(ctx context.Context, rules []View, workers int) []View {
	byTenant := map[string][]int{}
	var tenants []string
	for i, v := range rules {
		if _, ok := byTenant[v.TenantID]; !ok {
			tenants = append(tenants, v.TenantID)
		}
		byTenant[v.TenantID] = append(byTenant[v.TenantID], i)
	}
	keep := make([]bool, len(rules))
	sem := make(chan struct{}, workers)
	var wg sync.WaitGroup
	for _, t := range tenants {
		sem <- struct{}{}
		wg.Go(func() {
			defer func() { <-sem }()
			for _, i := range byTenant[t] {
				keep[i] = e.Enabled(ctx, t, rules[i].Kind)
			}
		})
	}
	wg.Wait()
	kept := rules[:0]
	for i, v := range rules {
		if keep[i] {
			kept = append(kept, v)
		}
	}
	return kept
}

// byLastTry orders rules by when they were last evaluated (by this engine,
// or as stored), never evaluated first; ties keep the source order. It
// also forgets the rules that are gone.
func (e *Engine) byLastTry(rules []View) []View {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.tried == nil {
		e.tried = map[string]time.Time{}
	}
	seen := make(map[string]bool, len(rules))
	last := make(map[string]time.Time, len(rules))
	for _, v := range rules {
		seen[v.ID] = true
		t := e.tried[v.ID]
		if v.Status != nil && v.Status.LastEval.After(t) {
			t = v.Status.LastEval
		}
		last[v.ID] = t
	}
	for id := range e.tried {
		if !seen[id] {
			delete(e.tried, id)
		}
	}
	slices.SortStableFunc(rules, func(a, b View) int { return last[a.ID].Compare(last[b.ID]) })
	return rules
}

// fairOrder interleaves tenants: the first rule of every tenant, then the
// second of every tenant, and so on, keeping each tenant's own order and
// the order in which tenants first appear.
func fairOrder(rules []View) []View {
	byTenant := map[string][]View{}
	var tenants []string
	for _, v := range rules {
		if _, ok := byTenant[v.TenantID]; !ok {
			tenants = append(tenants, v.TenantID)
		}
		byTenant[v.TenantID] = append(byTenant[v.TenantID], v)
	}
	out := make([]View, 0, len(rules))
	for round := 0; len(out) < len(rules); round++ {
		for _, t := range tenants {
			if round < len(byTenant[t]) {
				out = append(out, byTenant[t][round])
			}
		}
	}
	return out
}

func (e *Engine) one(ctx context.Context, v *View) (ok bool) {
	defer func() {
		if p := recover(); p != nil {
			e.Log.Error("alert evaluation panicked", "rule", v.ID, "panic", p)
			ok = false
		}
	}()
	if ctx.Err() != nil {
		return false
	}
	now := e.now()
	e.mu.Lock()
	if e.tried == nil {
		e.tried = map[string]time.Time{}
	}
	e.tried[v.ID] = now
	e.mu.Unlock()
	res := e.Eval.Evaluate(ctx, &v.Rule)
	prev := Status{State: OK}
	if v.Status != nil {
		prev = *v.Status
	}
	next := Next(&v.Rule, prev, res, e.now())
	if e.unchanged(v, next) {
		return res.Err == nil
	}
	if err := e.Rules.Save(ctx, &v.Rule, v.Status, next); err != nil {
		e.Log.Error("save alert state", "rule", v.ID, "err", err)
		return false
	}
	if next.State != prev.State {
		e.Log.Info("alert transition", "tenant", v.TenantID, "rule", v.ID, "from", prev.State, "to", next.State)
	}
	return res.Err == nil
}

// unchanged reports whether next can be left unsaved: it says what the
// stored status says, announces nothing, and the stored one is recent.
func (e *Engine) unchanged(v *View, next Status) bool {
	refresh := e.StateRefresh
	if refresh == 0 {
		refresh = defaultStateRefresh
	}
	prev := v.Status
	if refresh < 0 || prev == nil || next.LastEval.Sub(prev.LastEval) >= refresh {
		return false
	}
	if prev.State != next.State || !prev.Since.Equal(next.Since) || prev.Message != next.Message || !sameValue(prev.Value, next.Value) {
		return false
	}
	return Notification(&v.Rule, prev, next) == ""
}

func sameValue(a, b *float64) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

func (e *Engine) now() time.Time {
	if e.Now != nil {
		return e.Now()
	}
	return time.Now()
}
