package bootstrap

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"github.com/open-feature/go-sdk-contrib/providers/ofrep"
	"github.com/open-feature/go-sdk/openfeature"

	"github.com/nochaosio/nochaos/apps/services/internal/api"
	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/env"
	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/notify"
	"github.com/nochaosio/nochaos/apps/services/internal/objstore"
	"github.com/nochaosio/nochaos/apps/services/internal/run"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

// API runs the control plane API and portal BFF until the process is
// signalled. x comes from Setup (this repository) or from another edition.
func API(log *slog.Logger, x Extensions) {
	x = prepare(log, x, Need{Limits: true, Catalog: true, Accounts: true})
	ctx, cancel := run.Context()
	defer cancel()
	defer run.Trace(ctx, log, "api")()

	// The API serves requests and runs the background jobs: a larger pool.
	pool := run.Postgres(ctx, log, db.ConnectSized(20), "postgres://oop:oop@localhost:5432/oop", "connect postgres")
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		run.Fatal(log, "migrate", err)
	}
	if x.Migrate != nil {
		if err := x.Migrate(ctx, pool); err != nil {
			run.Fatal(log, "migrate edition", err)
		}
	}
	edition.BindLimits(x.Limits, pool)
	rdb := run.Redis(run.RedisTimeouts{Dial: 2 * time.Second})

	cfg := api.Config{
		Edition:            x.Edition,
		PublicSignup:       x.PublicSignup,
		Limits:             x.Limits,
		Provisioner:        x.Provisioner,
		Catalog:            x.Catalog,
		Accounts:           x.Accounts,
		Capabilities:       capabilities(env.String("CAPABILITIES", "")),
		PublicURL:          env.String("PUBLIC_URL", "http://localhost:18080"),
		IngestURL:          env.String("INGEST_URL", "http://localhost:14318"),
		FakeDataEndpoint:   env.String("FAKE_DATA_ENDPOINT", ""),
		CookieSecure:       env.Bool("COOKIE_SECURE", true),
		SMTPAddr:           env.String("SMTP_ADDR", ""),
		SMTPUser:           env.String("SMTP_USER", ""),
		SMTPPassword:       env.String("SMTP_PASSWORD", ""),
		MailFrom:           env.String("MAIL_FROM", ""),
		ClientIPHeader:     env.String("CLIENT_IP_HEADER", ""),
		XFFHops:            env.Int("CLIENT_IP_XFF_HOPS", 1),
		Features:           moduleFlags(log, env.String("FLAGS_URL", "")),
		ProberURL:          env.String("PROBER_URL", ""),
		ProberToken:        env.String("PROBER_RUN_TOKEN", ""),
		Objects:            replayStorage(ctx, log),
		NotifyCipher:       notifyCipher(log),
		DataExportCipher:   DataExportCipher(log),
		DataExportUploader: DataExportUploader(log, x),
		FlowURL:            env.String("FLOW_URL", ""),
		Extensions:         x.APIExtensions,
	}
	// Networks allowed to set CLIENT_IP_HEADER (see api.Config.TrustedProxies).
	trusted, err := api.ParseTrustedProxies(env.String("CLIENT_IP_TRUSTED_PROXIES", ""))
	if err != nil {
		run.Fatal(log, "CLIENT_IP_TRUSTED_PROXIES", err)
	}
	if cfg.ClientIPHeader != "" && len(trusted) == 0 {
		log.Warn("CLIENT_IP_HEADER is trusted from any peer; set CLIENT_IP_TRUSTED_PROXIES when the origin is reachable without the edge")
	}
	cfg.TrustedProxies = trusted
	srv := api.New(cfg, &store.Store{DB: pool, Limits: x.Limits, Catalog: x.Catalog, Lifecycle: x.Accounts}, rdb, metrics.New(), log)
	if !x.PublicSignup {
		headlessSetup(ctx, log, srv)
	}
	srv.RunBackground(ctx)
	if err := run.Serve(ctx, log, env.String("LISTEN", ":8080"), srv.Handler()); err != nil {
		run.Fatal(log, "serve", err)
	}
}

// headlessSetup creates the organization and its admin from ADMIN_EMAIL,
// ADMIN_USERNAME and ADMIN_PASSWORD when none exists yet (community).
// Without ADMIN_EMAIL it creates the default admin (admin, password admin,
// changed at the first sign-in) unless DEFAULT_ADMIN=false, which leaves
// the first run to the portal's setup screen.
func headlessSetup(ctx context.Context, log *slog.Logger, srv *api.Server) {
	email := env.String("ADMIN_EMAIL", "")
	if email == "" {
		if !env.Bool("DEFAULT_ADMIN", true) {
			return
		}
		created, err := srv.SetupDefaultAdmin(ctx)
		if err != nil {
			run.Fatal(log, "first run", err)
		}
		if created {
			log.Info("first run: sign in as admin, password admin; the portal asks for a new password at once",
				"username", api.DefaultAdminUsername)
		}
		return
	}
	username, pw := env.String("ADMIN_USERNAME", ""), env.String("ADMIN_PASSWORD", "")
	if username == "" || pw == "" {
		run.Fatal(log, "first run", errors.New("ADMIN_EMAIL needs ADMIN_USERNAME and ADMIN_PASSWORD"))
	}
	created, err := srv.SetupAdmin(ctx, env.String("ADMIN_ORGANIZATION", ""), email, username, pw)
	if err != nil {
		run.Fatal(log, "first run", err)
	}
	if created {
		log.Info("first run: organization and admin created from ADMIN_EMAIL", "admin", username)
	}
}

// moduleFlags connects OpenFeature to flagd over OFREP. Without FLAGS_URL
// (local runs, tests) every module is on.
func moduleFlags(log *slog.Logger, url string) *features.Flags {
	if url == "" {
		return nil
	}
	// SetProvider does not block: until flagd answers, evaluations return the
	// defaults (module on), so the API never waits on flagd to start.
	if err := openfeature.SetProvider(ofrep.NewProvider(url, ofrep.WithTimeout(500*time.Millisecond))); err != nil {
		log.Warn("feature flags disabled, every module on", "err", err)
		return nil
	}
	return features.New(openfeature.NewClient("api"), env.Duration("FLAGS_CACHE_TTL", 10*time.Second))
}

// replayStorage connects to the session replay bucket. Without S3_ENDPOINT
// sessions are indexed but recordings cannot be played (local runs, tests).
func replayStorage(ctx context.Context, log *slog.Logger) objstore.Store {
	endpoint := env.String("S3_ENDPOINT", "")
	if endpoint == "" {
		log.Warn("session replay storage disabled: S3_ENDPOINT is not set")
		return nil
	}
	obj, err := objstore.New(ctx, objstore.Config{
		Endpoint: endpoint, AccessKey: env.String("S3_ACCESS_KEY", ""), SecretKey: env.String("S3_SECRET_KEY", ""),
		Bucket: env.String("S3_BUCKET", "sessions"), Region: env.String("S3_REGION", "garage"), UseSSL: env.Bool("S3_SSL", false),
		CreateBucket: env.Bool("S3_CREATE_BUCKET", false),
	})
	if err != nil {
		run.Fatal(log, "session replay storage", err)
	}
	return obj
}

// notifyCipher seals the webhook URLs of notification channels. Without
// NOTIFY_KEY the API runs, but channels cannot be created or tested.
func notifyCipher(log *slog.Logger) *notify.Cipher {
	c, err := notify.NewCipher(env.String("NOTIFY_KEY", ""))
	if err != nil {
		run.Fatal(log, "notify key", err)
	}
	if c == nil {
		log.Warn("NOTIFY_KEY not set: notification channels are disabled")
	}
	return c
}

// capabilities reads CAPABILITIES (comma separated); empty keeps the default
// of a full installation (api.DefaultCapabilities).
func capabilities(v string) []string {
	if strings.TrimSpace(v) == "" {
		return nil
	}
	out := []string{}
	for _, c := range strings.Split(v, ",") {
		if c = strings.TrimSpace(c); c != "" {
			out = append(out, c)
		}
	}
	return out
}
