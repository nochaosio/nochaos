package main

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/open-feature/go-sdk-contrib/providers/ofrep"
	"github.com/open-feature/go-sdk/openfeature"

	"github.com/nochaosio/nochaos/apps/services/internal/alerts"
	"github.com/nochaosio/nochaos/apps/services/internal/env"
	"github.com/nochaosio/nochaos/apps/services/internal/features"
)

// kindModule is the module whose data a rule kind reads. Heartbeats read
// nothing but their own pings: the alerts module is enough.
var kindModule = map[alerts.Kind]features.Module{
	alerts.KindAPM:     features.APM,
	alerts.KindMetrics: features.Metrics,
	alerts.KindLogs:    features.Logs,
	alerts.KindEvents:  features.Events,
	alerts.KindRUM:     features.RUM,
	alerts.KindProbe:   features.Synthetics,
	alerts.KindLLM:     features.LLM,
	alerts.KindSLO:     features.SLO,
}

// ruleEnabled: a rule runs only while the alerts module and the module its
// kind reads are on for the tenant, so turning a module off also stops its
// evaluations and notifications (the API already answers 404 on its routes).
func ruleEnabled(set features.Set, kind alerts.Kind) bool {
	if !set.On(features.Alerts) {
		return false
	}
	m, ok := kindModule[kind]
	return !ok || set.On(m)
}

// moduleGate evaluates module flags through flagd (OFREP), like the API and
// the prober. Without FLAGS_URL every rule runs.
func moduleGate(pool *pgxpool.Pool, log interface{ Warn(string, ...any) }, interval time.Duration) func(context.Context, string, alerts.Kind) bool {
	url := env.String("FLAGS_URL", "")
	if url == "" {
		return nil
	}
	if err := openfeature.SetProvider(ofrep.NewProvider(url, ofrep.WithTimeout(500*time.Millisecond))); err != nil {
		log.Warn("feature flags disabled", "err", err)
		return nil
	}
	// The cache outlives a cycle, so each tenant costs one flagd load per
	// few cycles (served stale while it reloads), not one per cycle.
	flags := features.New(openfeature.NewClient("alerter"), env.Duration("FLAGS_CACHE_TTL", 2*interval))
	return func(ctx context.Context, tenant string, kind alerts.Kind) bool {
		set := flags.Modules(ctx, tenant, func(ctx context.Context) (features.Subject, error) {
			var sub features.Subject
			err := pool.QueryRow(ctx, `SELECT plan_id, kind FROM tenants WHERE id=$1`, tenant).Scan(&sub.Plan, &sub.Kind)
			return sub, err
		})
		return ruleEnabled(set, kind)
	}
}
