package api

import (
	"context"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// RunBackground runs the API control loops until ctx is done:
//   - activation: provisioning tenants become active once every component is healthy;
//   - reconcile: Redis (tenant state and privacy policies) is rebuilt from PostgreSQL;
//   - retention: rows of the stream analytics tables past their retention are deleted;
//   - rum: idle sessions are closed, expired recordings deleted, storage and quota published.
//
// Every replica runs these loops, but a pass runs once per interval across
// the cluster (job_runs, jobs_runner.go), the passes that must never overlap
// also hold an advisory lock, and every pass has a deadline.
func (s *Server) RunBackground(ctx context.Context) {
	go s.waitDeps(ctx, 2*time.Second) // /readyz (readiness.go)
	s.runPluginJobs(ctx)              // plugins.go
	s.runExtensionJobs(ctx)           // extensions.go
	// (Jobs of API extensions run in runExtensionJobs.)
	for _, j := range []job{
		{name: "activate", every: 5 * time.Second, run: s.activate, exclusive: true},
		{name: "events-ready", every: 5 * time.Second, run: s.eventsReady},
		// The events share of each account (edition.Quota): nothing to do
		// without one (the community edition) (telemetry_events_trim.go).
		{name: "trim-events", every: time.Minute, run: s.trimEvents, timeout: 5 * time.Minute, exclusive: true},
		{name: "reconcile", every: time.Minute, run: func(ctx context.Context) error { return s.state.Reconcile(ctx, s.store) }},
		{name: "reconcile-privacy", every: time.Minute, run: s.reconcilePrivacy},
		// Gauges are served by each replica's /metrics: every replica refreshes its own.
		{name: "tenant-gauges", every: 30 * time.Second, run: s.tenantGauges, local: true},
		// Fake data: every replica checks; one per account sends (fakedata.go).
		{name: "fake-data", every: fakeTick, run: s.fakeDataTick, local: true},
		// Stream analytics, errors, usage and quota rows past their retention (retention.go).
		{name: "retention", every: 5 * time.Minute, run: s.pruneStreamTables, timeout: 5 * time.Minute, exclusive: true},
		// Real user monitoring: idle sessions, retention and storage/quota.
		{name: "rum-reap", every: time.Minute, run: s.rumReap},
		{name: "rum-retention", every: time.Hour, run: s.rumRetention, timeout: 10 * time.Minute, exclusive: true},
		{name: "rum-storage", every: time.Minute, run: s.rumStorage},
		// MCP audit rows live 30 days (docs/mcp.md), account audit rows 400 days (docs/audit.md).
		{name: "audit-prune", every: time.Hour, run: func(ctx context.Context) error {
			_, err := s.store.PruneMCPAudit(ctx)
			if _, err2 := s.store.PruneAudit(ctx); err == nil {
				err = err2
			}
			return err
		}, timeout: 10 * time.Minute, exclusive: true},
	} {
		s.start(ctx, j)
	}
}

func (s *Server) activate(ctx context.Context) error {
	ts, err := s.store.Tenants(ctx, store.StatusProvisioning)
	if err != nil {
		return err
	}
	for _, t := range ts {
		// The edition's Provisioner says when the stores are ready: the
		// cloud probes the tenant's own stack, the fixed stores always are.
		if r, err := s.cfg.Provisioner.Ready(ctx, t.ID); err != nil || !r.Ready {
			continue
		}
		ok, err := s.store.Activate(ctx, t.ID)
		if err != nil {
			return err
		}
		if ok {
			// The edition's work on an active account (extension Activated),
			// before ingestion opens.
			s.activated(ctx, t.ID)
			// ClickHouse was just probed healthy: open events before the tenant
			// turns active, so its first events are never refused.
			if t.EventsEnabled {
				if err := s.state.SetEvents(ctx, t.ID, true); err != nil {
					return err
				}
			}
			if err := s.state.SetTenant(ctx, t.ID, store.StatusActive, t.PlanID); err != nil {
				return err
			}
			s.m.Inc("oop_api_tenants_activated_total")
			s.m.Add("oop_api_provisioning_seconds_total", int64(time.Since(t.CreatedAt).Seconds()))
			s.log.Info("tenant active", "tenant", t.ID, "provisioning", time.Since(t.CreatedAt).Round(time.Second))
		}
	}
	return nil
}

var tenantStatuses = []string{store.StatusPending, store.StatusProvisioning, store.StatusActive, store.StatusGrace, store.StatusExpired, store.StatusSuspended, store.StatusDeleted}

// tenantGauges publishes tenants per status and the age of the oldest
// tenant still provisioning (platform alert: provisioning stuck).
func (s *Server) tenantGauges(ctx context.Context) error {
	rows, err := s.store.DB.Query(ctx, `SELECT status, count(*),
		coalesce(max(extract(epoch FROM now() - created_at)) FILTER (WHERE status = 'provisioning'), 0)
		FROM tenants GROUP BY status`)
	if err != nil {
		return err
	}
	defer rows.Close()
	counts := map[string]float64{}
	oldest := 0.0
	for rows.Next() {
		var st string
		var n int64
		var age float64
		if err := rows.Scan(&st, &n, &age); err != nil {
			return err
		}
		counts[st] = float64(n)
		oldest = max(oldest, age)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, st := range tenantStatuses {
		v := counts[st]
		s.m.Gauge("oop_api_tenants", func() float64 { return v }, "status", st)
	}
	s.m.Gauge("oop_api_oldest_provisioning_seconds", func() float64 { return oldest })
	return nil
}

// eventsReady opens event ingestion once the tenant's ClickHouse is healthy.
func (s *Server) eventsReady(ctx context.Context) error {
	ts, err := s.store.Tenants(ctx, store.StatusActive, store.StatusGrace)
	if err != nil {
		return err
	}
	// Probes of several tenants at once: one slow ClickHouse does not hold the others.
	return forEachTenant(ctx, ts, jobTenantWorkers, func(ctx context.Context, t store.Tenant) error {
		if !t.EventsEnabled {
			return nil
		}
		if on, _ := s.rdb.Get(ctx, keys.TenantEvents(t.ID)).Result(); on == "1" {
			return nil
		}
		for _, h := range s.probe(ctx, t.ID, true) {
			if h.Component == backends.Events.Name && h.Status == "ok" {
				_ = s.state.SetEvents(ctx, t.ID, true)
				s.log.Info("events enabled", "tenant", t.ID)
			}
		}
		return nil
	})
}
