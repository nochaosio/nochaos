// Command prober runs the accounts' synthetic probes (docs/synthetics.md):
// it claims due probes from PostgreSQL, checks each target (HTTP, TCP, ICMP,
// DNS) and stores the result. It is the only platform service that dials
// addresses typed in by accounts, so it lives in its own namespace with
// egress to the internet only, and its guard refuses private addresses.
//
// POST /run (internal port, called by the API) checks a target once without
// storing anything: the portal's "Test" button.
package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"net/http"
	"time"

	"github.com/open-feature/go-sdk-contrib/providers/ofrep"
	"github.com/open-feature/go-sdk/openfeature"

	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/env"
	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/probes"
	"github.com/nochaosio/nochaos/apps/services/internal/run"
)

func main() {
	log := run.Logger("prober")
	ctx, cancel := run.Context()
	defer cancel()
	defer run.Trace(ctx, log, "prober")()
	pool := run.Postgres(ctx, log, db.Connect, "", "postgres")
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		run.Fatal(log, "migrate", err)
	}
	st := &probes.Store{DB: pool}
	// The platform's own services stay out of reach of every probe, even
	// with private targets allowed (PROBE_DENY_HOSTS, PROBE_DENY_CIDRS).
	deny, err := probes.ParseDenyList(env.String("PROBE_DENY_HOSTS", defaultDenyHosts), env.String("PROBE_DENY_CIDRS", ""))
	if err != nil {
		run.Fatal(log, "PROBE_DENY_CIDRS", err)
	}
	runner := &probes.Runner{
		Guard:    probes.Guard{AllowPrivate: env.Bool("ALLOW_PRIVATE_TARGETS", false), Deny: deny},
		Location: env.String("LOCATION", "default"),
	}
	if runner.Guard.AllowPrivate {
		log.Warn("private targets allowed: probes reach your private network, except the platform's own services", "denied_hosts", len(deny.Hosts), "denied_ranges", len(deny.Prefixes))
	}
	reg := metrics.New()
	sched := &probes.Scheduler{
		Store: st, Runner: runner, Log: log,
		Workers: env.Int("WORKERS", 64), PerTenant: env.Int("PER_TENANT", 8),
		OnResult: func(r probes.Result) {
			outcome := "success"
			if !r.Success {
				outcome = "failure"
			}
			reg.Inc("oop_prober_checks_total", "outcome", outcome)
		},
	}
	reg.Gauge("oop_prober_inflight", func() float64 { return float64(sched.Inflight()) })

	if flags := moduleFlags(log); flags != nil {
		sched.Enabled = func(ctx context.Context, tenant string) bool {
			return flags.Modules(ctx, tenant, func(ctx context.Context) (features.Subject, error) {
				var sub features.Subject
				err := pool.QueryRow(ctx, `SELECT plan_id, kind FROM tenants WHERE id=$1`, tenant).Scan(&sub.Plan, &sub.Kind)
				return sub, err
			}).On(features.Synthetics)
		}
	}

	go sched.Loop(ctx, env.Duration("TICK", time.Second))
	go prune(ctx, st, env.Duration("RETENTION", 31*24*time.Hour), log)

	mux := run.Mux(reg)
	token := env.String("RUN_TOKEN", "")
	mux.HandleFunc("POST /run", func(w http.ResponseWriter, r *http.Request) {
		if token != "" && subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Prober-Token")), []byte(token)) != 1 {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		var req struct {
			Module   probes.Module `json:"module"`
			Target   string        `json:"target"`
			TimeoutS int           `json:"timeout_s"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10)).Decode(&req); err != nil {
			http.Error(w, "invalid body", http.StatusBadRequest)
			return
		}
		if req.TimeoutS < 1 || req.TimeoutS > 60 {
			req.TimeoutS = 10
		}
		res := runner.Run(r.Context(), req.Module, req.Target, time.Duration(req.TimeoutS)*time.Second)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(res)
	})
	if err := run.Serve(ctx, log, env.String("LISTEN", ":8080"), mux); err != nil {
		run.Fatal(log, "serve", err)
	}
}

// prune deletes old results every hour.
func prune(ctx context.Context, st *probes.Store, keep time.Duration, log interface {
	Info(string, ...any)
	Warn(string, ...any)
}) {
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		n, err := st.Prune(ctx, keep)
		if err != nil && ctx.Err() == nil {
			log.Warn("pruning probe results", "err", err)
		} else if n > 0 {
			log.Info("pruned probe results", "rows", n)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// moduleFlags evaluates module.synthetics through flagd (OFREP), like the
// API. Without FLAGS_URL every account's probes run.
func moduleFlags(log interface{ Warn(string, ...any) }) *features.Flags {
	url := env.String("FLAGS_URL", "")
	if url == "" {
		return nil
	}
	if err := openfeature.SetProvider(ofrep.NewProvider(url, ofrep.WithTimeout(500*time.Millisecond))); err != nil {
		log.Warn("feature flags disabled", "err", err)
		return nil
	}
	return features.New(openfeature.NewClient("prober"), env.Duration("FLAGS_CACHE_TTL", 30*time.Second))
}

// defaultDenyHosts names the services of the Docker Compose installation
// (the edge and the portal are left out: they are the public entry point);
// the Helm chart passes its own names in PROBE_DENY_HOSTS.
const defaultDenyHosts = "postgres,redis,api,authz,tenant-router,alerter,mcp,rum-collector,pipeline,events-gw,flagd,objstore,mailpit,metrics,logs,traces,events,grafana,jaeger,kafka,flink,jobmanager"
