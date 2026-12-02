package api

import (
	"context"
	"sync"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// job is one background loop of the API (jobs.go). Every API replica runs
// the same loops; by default a pass runs once per interval across all of
// them (db.Claim), so two replicas do not double the database load.
type job struct {
	name  string
	every time.Duration
	run   func(context.Context) error
	// timeout bounds one pass (default: the interval, at least minJobTimeout),
	// so a stuck backend cannot hold a loop forever.
	timeout time.Duration
	// exclusive passes also hold a named advisory lock: never two at once,
	// even when one outlives its interval (purges, long reconciliations).
	exclusive bool
	// local passes run in every replica (readiness, per-replica gauges).
	local bool
}

const minJobTimeout = 20 * time.Second

func (j job) passTimeout() time.Duration {
	if j.timeout > 0 {
		return j.timeout
	}
	return max(j.every, minJobTimeout)
}

// start runs j every interval until ctx is done.
func (s *Server) start(ctx context.Context, j job) {
	go func() {
		t := time.NewTicker(j.every)
		defer t.Stop()
		for {
			s.pass(ctx, j)
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
		}
	}()
}

// pass runs one pass of j when this replica wins it.
func (s *Server) pass(ctx context.Context, j job) {
	if ctx.Err() != nil {
		return
	}
	shared := !j.local && s.store != nil && s.store.DB != nil
	if shared {
		ok, err := db.Claim(ctx, s.store.DB, "api:"+j.name, db.ClaimSlack(j.every))
		if err != nil {
			s.jobFailed(ctx, j, err)
			return
		}
		if !ok {
			return // another replica ran it within the interval
		}
		if j.exclusive {
			release, ok, err := db.TryLock(ctx, s.store.DB, "api:"+j.name)
			if err != nil {
				s.jobFailed(ctx, j, err)
				return
			}
			if !ok {
				s.m.Inc("oop_api_job_skipped_total", "job", j.name)
				return // the previous pass is still running somewhere
			}
			defer release()
		}
	}
	pctx, cancel := context.WithTimeout(ctx, j.passTimeout())
	defer cancel()
	start := time.Now()
	err := j.run(pctx)
	s.m.Inc("oop_api_job_runs_total", "job", j.name)
	s.m.Add("oop_api_job_milliseconds_total", time.Since(start).Milliseconds(), "job", j.name)
	if err != nil {
		s.jobFailed(ctx, j, err)
	}
}

func (s *Server) jobFailed(ctx context.Context, j job, err error) {
	if ctx.Err() != nil {
		return // shutting down
	}
	s.m.Inc("oop_api_job_errors_total", "job", j.name)
	s.log.Warn("background loop", "job", j.name, "err", err)
}

// jobTenantWorkers bounds how many tenants a job works on at once: enough
// that one slow tenant backend does not delay the others, few enough that
// the tenants' stores and the API's pool are not flooded.
const jobTenantWorkers = 8

// forEachTenant calls f for every tenant with at most workers at a time. A
// failing tenant does not stop the others; the first error is returned.
func forEachTenant(ctx context.Context, ts []store.Tenant, workers int, f func(context.Context, store.Tenant) error) error {
	var (
		mu    sync.Mutex
		first error
		wg    sync.WaitGroup
	)
	sem := make(chan struct{}, max(1, workers))
	for _, t := range ts {
		select {
		case sem <- struct{}{}:
		case <-ctx.Done():
			wg.Wait()
			if first == nil {
				first = ctx.Err()
			}
			return first
		}
		wg.Add(1)
		go func() {
			defer func() { <-sem; wg.Done() }()
			if err := f(ctx, t); err != nil {
				mu.Lock()
				if first == nil {
					first = err
				}
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	return first
}
