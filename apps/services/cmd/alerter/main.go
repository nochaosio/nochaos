// Command alerter evaluates the in-platform alert rules (docs/decisions.md D25).
// Several replicas can run: tenants are split in shards, and per shard a
// PostgreSQL advisory lock and a claim in job_runs elect who evaluates it.
package main

import (
	"context"
	"log/slog"
	"strconv"
	"sync/atomic"
	"time"

	"github.com/nochaosio/nochaos/apps/services/pkg/bootstrap"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"

	"github.com/nochaosio/nochaos/apps/services/internal/alerts"
	"github.com/nochaosio/nochaos/apps/services/internal/api"
	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/env"
	"github.com/nochaosio/nochaos/apps/services/internal/llm"
	"github.com/nochaosio/nochaos/apps/services/internal/mail"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/notify"
	"github.com/nochaosio/nochaos/apps/services/internal/probes"
	"github.com/nochaosio/nochaos/apps/services/internal/rumstore"
	"github.com/nochaosio/nochaos/apps/services/internal/run"
)

func main() {
	log := run.Logger("alerter")
	// The edition: the community's fixed stores, or a t-<id> stack each.
	x := bootstrap.Setup(log)
	ctx, cancel := run.Context()
	defer cancel()
	defer run.Trace(ctx, log, "alerter")()

	pool := run.Postgres(ctx, log, db.Connect, "", "postgres")
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		run.Fatal(log, "migrate", err)
	}
	edition.BindLimits(x.Limits, pool)
	st := &alerts.Store{DB: pool, Limits: x.Limits}
	reg := metrics.New()
	interval := env.Duration("INTERVAL", 60*time.Second)
	// Tenants are split in SHARDS by a hash of their id. Each shard has its
	// own lock and its own deadline, so a slow shard does not hold the
	// others, and several replicas share the shards between them.
	shards := max(1, env.Int("SHARDS", 4))
	var lastOK atomic.Int64
	shardRules := make([]atomic.Int64, shards)
	reg.Gauge("oop_alerter_rules", func() float64 {
		var n int64
		for i := range shardRules {
			n += shardRules[i].Load()
		}
		return float64(n)
	})
	reg.Gauge("oop_alerter_last_cycle_timestamp_seconds", func() float64 { return float64(lastOK.Load()) })
	eval := alerts.NewEvaluator()
	eval.RUM = &rumstore.Store{DB: pool}
	eval.HB = &alerts.HeartbeatStore{DB: pool}
	eval.Probes = &probes.Store{DB: pool}
	eval.LLMPrices = (&llm.Store{DB: pool}).Catalog
	// SLO burn-rate rules use the same queries and math as the SLO pages.
	eval.SLO = &api.SLOAlerts{DB: pool}
	// Rules of a module turned off for the account do not run (modules.go).
	gate := moduleGate(pool, log, interval)
	workers := max(1, env.Int("WORKERS", 16)/shards)
	engines := make([]*alerts.Engine, shards)
	for i := range engines {
		engines[i] = &alerts.Engine{
			Rules: alerts.Shard{Store: st, N: i, Of: shards}, Eval: eval, Workers: workers,
			TenantWorkers: env.Int("TENANT_WORKERS", 4), Log: log, Enabled: gate,
			OnCycle: func(n, failed int, took time.Duration) {
				shardRules[i].Store(int64(n))
				reg.Add("oop_alerter_evaluations_total", int64(n))
				reg.Add("oop_alerter_evaluation_failures_total", int64(failed))
				reg.Add("oop_alerter_cycle_milliseconds_total", took.Milliseconds())
			},
		}
	}
	// Notifications (docs/notifications.md): the transitions Save queues are
	// delivered from here. Without NOTIFY_KEY nothing can be decrypted, so the
	// worker does not start (and no channel can exist).
	cipher, err := notify.NewCipher(env.String("NOTIFY_KEY", ""))
	if err != nil {
		run.Fatal(log, "notify key", err)
	}
	// E-mail channels go through the platform's SMTP relay (same variables as the API).
	if m, ok := mail.FromEnv(env.String, env.String("PUBLIC_URL", "")); ok {
		notify.SetMailer(m)
	} else {
		log.Warn("SMTP_ADDR not set: e-mail notification channels cannot deliver")
	}
	if cipher != nil {
		w := &notify.Worker{Store: &notify.Store{DB: pool, Cipher: cipher}, PublicURL: env.String("PUBLIC_URL", ""), Log: log, M: reg}
		go w.Run(ctx)
	} else {
		log.Warn("NOTIFY_KEY not set: alert notifications are off")
	}
	for i, eng := range engines {
		shardOK := new(atomic.Int64)
		reg.Gauge("oop_alerter_shard_last_cycle_timestamp_seconds", func() float64 { return float64(shardOK.Load()) }, "shard", strconv.Itoa(i))
		go every(ctx, interval, func(ctx context.Context) {
			if cycle(ctx, st, eng, i, shards, interval, reg, log) {
				now := time.Now().Unix()
				shardOK.Store(now)
				lastOK.Store(now)
			}
		})
	}
	// History is pruned once an hour across the replicas.
	go every(ctx, time.Hour, func(ctx context.Context) {
		if ok, err := st.Claim(ctx, 0, 1, db.ClaimSlack(time.Hour)); err != nil || !ok {
			return
		}
		if err := st.Prune(ctx, 30*24*time.Hour); err != nil && ctx.Err() == nil {
			log.Warn("prune alert history", "err", err)
		}
	})
	mux := run.Mux(reg)
	if err := run.Serve(ctx, log, env.String("LISTEN", ":8080"), mux); err != nil {
		run.Fatal(log, "serve", err)
	}
}

// every runs f now and then every d until ctx is done.
func every(ctx context.Context, d time.Duration, f func(context.Context)) {
	t := time.NewTicker(d)
	defer t.Stop()
	for {
		f(ctx)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// cycle evaluates one shard when this replica wins it: the shard's lock (no
// two evaluations of a shard at once) and then its claim (at most one per
// interval across the replicas, whatever the phase of their tickers). It
// reports whether it evaluated the shard to the end.
func cycle(ctx context.Context, st *alerts.Store, eng *alerts.Engine, shard, shards int, interval time.Duration, reg *metrics.Registry, log *slog.Logger) bool {
	// The cycle never outlives its interval, so a stuck backend cannot pile cycles up.
	ctx, cancel := context.WithTimeout(ctx, interval)
	defer cancel()
	release, ok, err := st.LockShard(ctx, shard, shards)
	if err != nil {
		log.Warn("alerter lock", "shard", shard, "err", err)
		return false
	}
	if !ok {
		return false // another replica evaluates this shard now
	}
	defer release()
	if ok, err := st.Claim(ctx, shard, shards, db.ClaimSlack(interval)); err != nil || !ok {
		if err != nil {
			log.Warn("alerter claim", "shard", shard, "err", err)
		}
		return false // evaluated within this interval by another replica
	}
	if _, err := eng.Cycle(ctx); err != nil {
		reg.Inc("oop_alerter_cycle_errors_total")
		if ctx.Err() != nil {
			reg.Inc("oop_alerter_cycle_deadline_total")
		}
		log.Warn("alerter cycle", "shard", shard, "err", err)
		return false
	}
	return true
}
