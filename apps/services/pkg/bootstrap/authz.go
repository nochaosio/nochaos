package bootstrap

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/nochaosio/nochaos/apps/services/internal/authz"
	"github.com/nochaosio/nochaos/apps/services/internal/env"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/run"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

// Authz runs Envoy's ext_authz for the ingestion path until the process is
// signalled. In the community edition there is no admission by plan: only
// the token, the organization's status, the rate guard and the payload
// limits decide.
func Authz(log *slog.Logger, x Extensions) {
	x = prepare(log, x, Need{Limits: true})
	ctx, cancel := run.Context()
	defer cancel()
	defer run.Trace(ctx, log, "authz")()

	rdb := run.Redis(run.RedisTimeouts{Dial: time.Second, Read: 500 * time.Millisecond, Write: 500 * time.Millisecond})
	if env.String("DATABASE_URL", "") == "" {
		run.Fatal(log, "DATABASE_URL required for durable ingestion limits", fmt.Errorf("missing database"))
	}
	// pgxpool.New, not db.Connect: authz starts without a startup ping.
	pool := run.Postgres(ctx, log, pgxpool.New, "", "authz database")
	defer pool.Close()
	edition.BindLimits(x.Limits, pool)
	cfg := authz.Config{
		Limits:       x.Limits,
		CheckPayload: true,
		PathPrefix:   env.String("PATH_PREFIX", "/check"),
		FreshFor:     env.Duration("CACHE_FRESH", 5*time.Second),
		StaleFor:     env.Duration("CACHE_STALE", 60*time.Second),
		Replicas:     env.Int("REPLICAS", 1),
		// Missing or unknown tokens per client address and minute (0: off).
		BadKeysPerMinute: env.Int("BAD_KEYS_PER_MINUTE", 600),
		XFFHops:          env.Int("CLIENT_IP_XFF_HOPS", 1),
		Messages:         x.AuthzMessages,
		Class:            x.Class,
	}
	m := metrics.New()
	// The admission of the account class and the admission by volume come
	// from the edition; without them the accounts of the class are refused
	// (503) and no request is metered.
	if x.ClassAdmission != nil {
		cfg.ClassAdmission = x.ClassAdmission(authzHost{db: pool, limits: x.Limits, m: m})
	}
	if x.Admission != nil {
		cfg.Admission = x.Admission(authzHost{db: pool, limits: x.Limits, m: m})
	}
	srv := authz.New(cfg, rdb, m)
	go srv.Watch(ctx)
	go srv.RunAdmission(ctx)
	go srv.RunPeers(ctx, env.String("HOSTNAME", "authz"))

	mux := run.Mux(m)
	mux.Handle("/", srv)
	err := run.Serve(ctx, log, env.String("LISTEN", ":9000"), mux)
	// Requests are drained: hand unused leased allowance back to Postgres.
	cctx, ccancel := context.WithTimeout(context.Background(), 5*time.Second)
	srv.CloseAdmission(cctx)
	ccancel()
	if err != nil {
		run.Fatal(log, "serve", err)
	}
}

// authzHost is what authz offers the admission extension.
type authzHost struct {
	db     *pgxpool.Pool
	limits edition.Limits
	m      *metrics.Registry
}

func (h authzHost) DB() *pgxpool.Pool                   { return h.db }
func (h authzHost) Limits() edition.Limits              { return h.limits }
func (h authzHost) Inc(metric string, labels ...string) { h.m.Inc(metric, labels...) }
func (h authzHost) Observe(metric string, seconds float64) {
	h.m.Histogram(metric).Observe(seconds)
}
