package probes

import (
	"context"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"
)

// Scheduler claims due probes and runs them on a bounded pool. Several
// replicas can run: claiming uses SKIP LOCKED, so a probe runs once per
// interval whichever replica takes it.
type Scheduler struct {
	Store  *Store
	Runner *Runner
	Log    *slog.Logger
	// Workers caps concurrent checks; PerTenant caps one account's share,
	// so an account with many slow targets cannot starve the others.
	Workers   int
	PerTenant int
	// Enabled reports whether the synthetics module is on for the account
	// (feature flag). Nil means always on. A probe of an account with the
	// module off is skipped (its schedule still moves on).
	Enabled func(ctx context.Context, tenant string) bool
	// OnResult is called after each check (metrics).
	OnResult func(r Result)

	inflight  atomic.Int64
	mu        sync.Mutex
	perTenant map[string]int
	modules   moduleCache
}

// Inflight is the number of checks running now.
func (s *Scheduler) Inflight() int64 { return s.inflight.Load() }

// Loop claims every tick until ctx ends, then waits for running checks.
func (s *Scheduler) Loop(ctx context.Context, tick time.Duration) {
	if s.Workers <= 0 {
		s.Workers = 64
	}
	if s.PerTenant <= 0 {
		s.PerTenant = 8
	}
	s.perTenant = map[string]int{}
	s.modules.ttl = 30 * time.Second
	var wg sync.WaitGroup
	t := time.NewTicker(tick)
	defer t.Stop()
	for {
		free := s.Workers - int(s.inflight.Load())
		if free > 0 {
			due, err := s.Store.Claim(ctx, free)
			if err != nil && ctx.Err() == nil {
				s.Log.Warn("claiming probes", "err", err)
			}
			for _, p := range due {
				if !s.take(p.TenantID) {
					// Over the account's share: the next run comes at its
					// next interval; the account's own load is the cause.
					s.Log.Debug("probe skipped, account at its concurrency share", "tenant", p.TenantID, "probe", p.ID)
					continue
				}
				s.inflight.Add(1)
				wg.Add(1)
				go func(p Probe) {
					defer wg.Done()
					defer s.inflight.Add(-1)
					defer s.release(p.TenantID)
					s.one(ctx, p)
				}(p)
			}
		}
		select {
		case <-ctx.Done():
			wg.Wait()
			return
		case <-t.C:
		}
	}
}

func (s *Scheduler) take(tenant string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.perTenant[tenant] >= s.PerTenant {
		return false
	}
	s.perTenant[tenant]++
	return true
}

func (s *Scheduler) release(tenant string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.perTenant[tenant]--; s.perTenant[tenant] <= 0 {
		delete(s.perTenant, tenant)
	}
}

func (s *Scheduler) one(ctx context.Context, p Probe) {
	if s.Enabled != nil && !s.Enabled(ctx, p.TenantID) {
		return
	}
	m, err := s.modules.get(ctx, s.Store, p.TenantID, p.Module)
	var r Result
	if err != nil {
		r = Result{At: time.Now().UTC(), Location: s.Runner.Location, Error: "module " + p.Module + " is not available: " + err.Error()}
	} else {
		r = s.Runner.Run(ctx, m, p.Target, time.Duration(p.TimeoutS)*time.Second)
	}
	if ctx.Err() != nil {
		return // shutting down: a check cut short is not a failure of the target
	}
	// The result is saved even if the request context ends now.
	sctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	if err := s.Store.Save(sctx, p.TenantID, p.ID, r); err != nil {
		s.Log.Warn("saving a probe result", "tenant", p.TenantID, "probe", p.ID, "err", err)
		return
	}
	if s.OnResult != nil {
		s.OnResult(r)
	}
}

// moduleCache keeps custom modules for a short while: a probe at 30 s
// should not read its module on every run.
type moduleCache struct {
	mu  sync.Mutex
	ttl time.Duration
	m   map[string]cachedModule
}

type cachedModule struct {
	mod Module
	at  time.Time
}

func (c *moduleCache) get(ctx context.Context, st *Store, tenant, name string) (Module, error) {
	if m, ok := Builtin(name); ok {
		return m, nil
	}
	key := tenant + "\x00" + name
	c.mu.Lock()
	if c.m == nil {
		c.m = map[string]cachedModule{}
	}
	e, ok := c.m[key]
	c.mu.Unlock()
	if ok && time.Since(e.at) < c.ttl {
		return e.mod, nil
	}
	m, err := st.Module(ctx, tenant, name)
	if err != nil {
		return Module{}, err
	}
	c.mu.Lock()
	if len(c.m) > 10000 {
		c.m = map[string]cachedModule{}
	}
	c.m[key] = cachedModule{mod: m, at: time.Now()}
	c.mu.Unlock()
	return m, nil
}
