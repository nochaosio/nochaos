package bootstrap

import (
	"context"
	"log/slog"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/collector"
	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/env"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/objstore"
	"github.com/nochaosio/nochaos/apps/services/internal/rumstore"
	"github.com/nochaosio/nochaos/apps/services/internal/run"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

// RUMCollector runs the real user monitoring collector (browser sessions:
// rrweb batches with Web Vitals) until the process is signalled. What each
// tenant may record comes from x.Limits (the community guards by default).
func RUMCollector(log *slog.Logger, x Extensions) {
	x = prepare(log, x, Need{Limits: true})
	ctx, cancel := run.Context()
	defer cancel()
	defer run.Trace(ctx, log, "rum-collector")()

	pool := run.Postgres(ctx, log, db.Connect, "postgres://oop:oop@localhost:5432/oop", "connect postgres")
	defer pool.Close()
	// The API owns the migrations; the collector only needs them applied.
	if err := db.WaitMigrated(ctx, pool, "016_rum_sessions.sql", 2*time.Minute); err != nil {
		run.Fatal(log, "schema", err)
	}

	obj, err := objstore.New(ctx, objstore.Config{
		Endpoint: env.String("S3_ENDPOINT", "localhost:3900"), AccessKey: env.String("S3_ACCESS_KEY", ""), SecretKey: env.String("S3_SECRET_KEY", ""),
		Bucket: env.String("S3_BUCKET", "sessions"), Region: env.String("S3_REGION", "garage"), UseSSL: env.Bool("S3_SSL", false),
		CreateBucket: env.Bool("S3_CREATE_BUCKET", false),
	})
	if err != nil {
		run.Fatal(log, "object storage", err)
	}

	m := metrics.New()
	cfg := collector.Config{
		MaxEvents: env.Int("MAX_EVENTS", 5000), MaxBodyBytes: int64(env.Int("MAX_BODY_MIB", 8)) << 20,
		PlanTTL: env.Duration("PLAN_TTL", 10*time.Second), UsageFlush: env.Duration("USAGE_FLUSH", 5*time.Second),
	}
	// What each tenant may record, asked with its plan id (cached): the
	// cloud's plans, or the community's guards, which ignore the plan.
	edition.BindLimits(x.Limits, pool)
	cfg.PlanLimits = x.Limits
	svc := collector.New(cfg, &rumstore.Store{DB: pool}, obj, tenantPlans{&store.Store{DB: pool}}, m, log)
	go svc.Run(ctx)
	err = run.Serve(ctx, log, env.String("LISTEN", ":8090"), svc.Handler())
	fctx, fcancel := context.WithTimeout(context.Background(), 10*time.Second)
	svc.Flush(fctx)
	fcancel()
	if err != nil {
		run.Fatal(log, "serve", err)
	}
}

// tenantPlans reads a tenant's plan from the management database.
type tenantPlans struct{ st *store.Store }

func (t tenantPlans) TenantPlan(ctx context.Context, tenant string) (string, error) {
	tn, err := t.st.Tenant(ctx, tenant)
	if err != nil {
		return "", err
	}
	return tn.PlanID, nil
}

// ReplayAlways keeps the recording of an account owned by a shared
// read-only user, whatever its plan stores: its visitors play its sessions.
func (t tenantPlans) ReplayAlways(ctx context.Context, tenant string) bool {
	var shared bool
	err := t.st.DB.QueryRow(ctx, `SELECT u.read_only FROM tenants t JOIN users u ON u.id = t.user_id WHERE t.id = $1`, tenant).Scan(&shared)
	return err == nil && shared
}
