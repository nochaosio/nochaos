// Package api is the control plane API and the portal BFF (docs/decisions.md D6):
// accounts and sessions, ingestion tokens, usage and insights, RED queries, and the authenticated Grafana/Jaeger proxy.
//
// Files are named by domain. Each domain registers its routes in
// <domain>_routes.go, and Handler (this file) calls them in turn:
//
//	auth*        sign-up, sign-in, sessions (requireSession), modules
//	account*     the account, members and invitations, environments, keys, privacy, health, deletion
//	usage*       usage and insights
//	telemetry_*  queries over the tenant stores (events, traces, errors, infra, RED, raw metrics and logs), Grafana/Jaeger proxy
//	analytics_*  stream analytics from Flink (service graph, deployments, failure and log patterns, schema) and SLOs
//	alerts*      alert rules and heartbeats
//	rum*         real user monitoring and session replay
//	mcp*         MCP server keys and what an MCP key may call
//	config_*     configuration as code: export, plan and apply YAML or JSON documents
//	jobs*        background loops (RunBackground)
//	routes.go, middleware.go, respond.go: route kinds, CSRF and metrics middleware, JSON responses
//	mail.go (outgoing email), roles.go (minimum role per route), slo_eval.go (SLO math),
//	retention.go (stream analytics retention): names that docs outside the code link to
//
// testdata/routes.golden pins every route and the middleware it runs behind.
package api

import (
	"cmp"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/netip"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/dataexport"
	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/notify"
	"github.com/nochaosio/nochaos/apps/services/internal/objstore"
	"github.com/nochaosio/nochaos/apps/services/internal/privacy"
	"github.com/nochaosio/nochaos/apps/services/internal/rumstore"
	"github.com/nochaosio/nochaos/apps/services/internal/run"
	"github.com/nochaosio/nochaos/apps/services/internal/state"
	"github.com/nochaosio/nochaos/apps/services/pkg/sdk/plugin"

	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/internal/ttlcache"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/extension"
)

type Config struct {
	// Edition is community (the zero value) or cloud (the managed service),
	// as the portal reads it (docs/editions.md).
	Edition edition.Edition
	// PublicSignup: an API extension serves POST /api/auth/signup
	// (bootstrap.Extensions.PublicSignup). Off: one organization, made by the
	// first run (POST /api/setup), people join by invitation.
	PublicSignup bool
	// Limits answers what an organization may use. Nil: no commercial
	// limit (edition.NoLimits); another edition passes its own.
	Limits edition.Limits
	// Provisioner creates the stores of an organization and reports when
	// they are ready. Nil: the fixed stores in the community edition; in the
	// cloud, stores per tenant made outside the platform (another edition's
	// tenant-sync), ready once every component answers the platform's probe.
	Provisioner edition.Provisioner
	// Catalog names the plan of a new organization and validates the plan a
	// sign-up picked. Nil: edition.NoCatalog.
	Catalog edition.Catalog
	// Accounts hears the life of organizations. Nil: edition.NoAccounts.
	Accounts edition.Accounts
	// Capabilities this installation offers to plugins (nil = DefaultCapabilities);
	// CAPABILITIES. A plugin whose required capability is missing is listed as
	// unavailable and mounts nothing.
	Capabilities []string
	PublicURL    string // portal URL, used in emails (make dev: http://localhost:18080)
	IngestURL    string // shown in snippets (make dev: http://localhost:14318)
	// FakeDataEndpoint is the ingestion base URL the API itself can reach
	// (Compose: http://edge:4318) for fake data (fakedata.go). Empty: fake
	// data is not offered.
	FakeDataEndpoint string
	CookieSecure     bool
	SMTPAddr         string // mailpit in kind
	SMTPUser         string // provider relays require PLAIN auth
	SMTPPassword     string
	MailFrom         string // empty: no-reply on the public domain
	// Sign-ups per client address and in total, per hour (0 = defaults).
	// ClientIPHeader is a header the edge sets with the client address
	// (CF-Connecting-IP behind Cloudflare). Empty: the last X-Forwarded-For hop.
	ClientIPHeader string
	// TrustedProxies, when set, limits ClientIPHeader to requests whose
	// last hop is one of these networks (the cloudflared pods, or the
	// Cloudflare ranges when the origin is a public address). Empty trusts
	// the header from anyone, as before.
	TrustedProxies []netip.Prefix
	// XFFHops is how many proxies in front of the API append the address
	// they received the request from to X-Forwarded-For (CLIENT_IP_XFF_HOPS).
	// The client address is that many entries from the right; everything to
	// its left was written by the client. 0 means 1: Envoy (Envoy Gateway in
	// the cluster, the edge container in make dev) with use_remote_address
	// and no trusted hops of its own.
	XFFHops int
	// Features decides which optional modules each account sees (flagd via
	// OpenFeature). Nil turns every module on.
	Features *features.Flags
	// Objects is the session replay bucket (recordings). Nil means no
	// replay storage: sessions are still listed, playback answers 503.
	Objects objstore.Store
	// ProberURL is cmd/prober's internal address (POST /run), used by the
	// "Test" and "Run now" buttons; ProberToken authenticates the API to it.
	// Empty: those buttons answer 503 (probes still run on schedule).
	ProberURL   string
	ProberToken string
	// NotifyCipher seals the webhook URLs of notification channels (NOTIFY_KEY).
	// Nil: channels cannot be created or tested (503).
	NotifyCipher *notify.Cipher
	// DataExportCipher seals the secret keys of data export destinations;
	// DataExportUploader tests a destination before it is saved. Nil
	// cipher: data export cannot be configured (503).
	DataExportCipher   *dataexport.Cipher
	DataExportUploader dataexport.Uploader
	// Extensions add routes and jobs from outside this module
	// (pkg/extension): another edition's routes, for one.
	Extensions []extension.API
	// FlowURL is the Telemetry Flow lab the flow module embeds at /flow-lab/
	// (FLOW_URL). Empty: the module answers 503 even when its flag is on.
	FlowURL string
}

type Server struct {
	cfg     Config
	store   *store.Store
	rum     *rumstore.Store
	objects objstore.Store
	rdb     *redis.Client
	// bootState caches GET /api/boot (auth_password.go).
	bootState bootCache
	// fake: the fake data runs of this replica (fakedata.go).
	fake   fakeRuns
	state  state.State
	m      *metrics.Registry
	log    *slog.Logger
	client *http.Client
	mailer Mailer
	// mailq is the bounded queue sendMail feeds (mail.go).
	mailq mailQueue
	// queries caps concurrent expensive queries (query_limit.go).
	queries queryLimiter
	// redCache shares the RED services table between callers (issue #53).
	redCache *ttlcache.Cache[map[string]any]
	// overviewCache shares the Overview (redOverview) the same way.
	overviewCache *ttlcache.Cache[map[string]any]
	// backendURL resolves a tenant component URL; replaced in tests.
	backendURL func(component, tenant string) string
	roles      *roleCache
	// profiles: the access profile of a member, as "name\n{json permissions}" or "".
	profiles *roleCache
	// plugins: the plugins this server hosts (plugins.go).
	plugins      *plugin.Registry
	pluginsOnce  sync.Once
	pluginMounts []pluginMount
	pluginJobs   []pluginJob
	// extensions (extensions.go): what Config.Extensions registered.
	extOnce   sync.Once
	extRoutes []extRoute
	// extRoles maps the patterns of Authenticated extension routes to the
	// role each declared (requiredRole).
	extRoles *http.ServeMux
	extJobs  []job
	// extMe and extVerified: what extensions add to /api/me and run after
	// a verification started an account.
	extMe        []extension.MeFields
	extUsage     []extension.UsageFields
	extVerified  []func(ctx context.Context, tenant string)
	extActivated []func(ctx context.Context, tenant string)
	extChecks    []extension.SessionCheck
	// mfaPolicy caches whether an account requires a second factor (auth_mfa.go).
	mfaPolicy *ttlcache.Cache[bool]
	// tenantStatus caches the account status requireSession checks (auth_session.go).
	tenantStatus *ttlcache.Cache[string]
	// parseRangeFn overrides plan-aware range parsing in unit tests.
	parseRangeFn func(r *http.Request, tenant string) (string, error)
	// subject loads what feature flag rules target; replaced in tests.
	subject func(ctx context.Context, sess Session) (features.Subject, error)
	// routeSeen observes route registration (routes.seen); tests only.
	routeSeen func(pattern string, registered, inner any)
	// MCP keys (mcp.go, mcp_guard.go): how a key hash is resolved, the
	// privacy policies applied to their answers and where calls are audited.
	// The store backs all three; tests replace them.
	mcpLookup func(ctx context.Context, hash string) (store.MCPToken, error)
	// configLookup resolves a configuration key (config_keys.go).
	configLookup func(ctx context.Context, hash string) (store.ConfigToken, error)
	mcpPrivacy   *privacy.Cache
	mcpAudit     func(tenant string, c store.MCPCall)
	// ready is set once Redis and Postgres answered (readiness.go).
	ready depsReady
}

func New(cfg Config, st *store.Store, rdb *redis.Client, m *metrics.Registry, log *slog.Logger) *Server {
	s := &Server{
		cfg: cfg, store: st, objects: cfg.Objects, rdb: rdb, state: state.State{R: rdb}, m: m, log: log,
		client: &http.Client{Timeout: 10 * time.Second, Transport: run.Transport(nil)},
		mailer: SMTPMailer{Addr: cfg.SMTPAddr, From: cmp.Or(cfg.MailFrom, defaultMailFrom(cfg.PublicURL)), User: cfg.SMTPUser, Password: cfg.SMTPPassword},
	}
	if st != nil {
		s.rum = &rumstore.Store{DB: st.DB} // unit tests run without a database
		s.mcpLookup = st.MCPTokenByHash
		s.configLookup = st.ConfigTokenByHash
		s.mcpPrivacy = privacy.NewCache(func(ctx context.Context, tenant string) ([]byte, error) {
			var raw []byte
			err := st.DB.QueryRow(ctx, `SELECT policy FROM privacy_policies WHERE tenant_id=$1`, tenant).Scan(&raw)
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, nil
			}
			return raw, err
		})
	}
	s.initEdition()
	s.backendURL = defaultBackendURL
	s.redCache = newREDCache(s)
	s.overviewCache = newOverviewCache(s)
	s.mfaPolicy = newMFAPolicyCache(s)
	s.tenantStatus = newTenantStatusCache(s)
	s.subject = s.storeSubject
	s.roles = newRoleCache(func(ctx context.Context, tenant, user string) (string, error) {
		return st.Role(ctx, tenant, user)
	})
	s.profiles = newRoleCache(func(ctx context.Context, tenant, user string) (string, error) {
		if st == nil || st.DB == nil {
			return "", nil
		}
		return encodeProfile(st.MemberProfile(ctx, tenant, user))
	})
	// E-mail notification channels are tested from here and need the same relay.
	if cfg.SMTPAddr != "" {
		notify.SetMailer(s.mailer)
	}
	return s
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	rt := routes{mux: mux, s: s, seen: s.routeSeen}
	rt.public("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
	rt.public("GET /readyz", s.readyz)
	rt.handle("GET /metrics", s.m)

	// One function per domain, each in its <domain>_routes.go.
	s.authRoutes(rt)
	s.dashboardRoutes(rt)
	s.templatesRoutes(rt)
	s.anomaliesRoutes(rt)
	s.incidentsRoutes(rt)
	s.catalogRoutes(rt)
	s.notebooksRoutes(rt)
	s.accountRoutes(rt)
	s.auditRoutes(rt)
	s.setupRoutes(rt)
	s.fakeDataRoutes(rt)
	s.usageRoutes(rt)
	s.telemetryRoutes(rt)
	s.analyticsRoutes(rt)
	s.alertsRoutes(rt)
	s.notificationsRoutes(rt)
	s.rumRoutes(rt)
	s.mcpRoutes(rt)
	s.probesRoutes(rt)
	s.llmRoutes(rt)
	s.configRoutes(rt)
	s.profilesRoutes(rt)
	s.mountExtensions(rt) // extensions.go
	s.mountPlugins(rt)

	return s.instrument(httpsOnly(secureHeaders(csrf(cleanInput(compressJSON(mux))))))
}
