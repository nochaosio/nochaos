// Package extension is how code outside this module adds HTTP routes and
// background jobs to the API, and what it may rely on while doing so
// (docs/editions.md#extension-points).
//
// another edition builds its own API binary on top of package bootstrap and
// hands it its extensions (bootstrap.Extensions.APIExtensions). An
// extension never reaches into the
// server: it gets a Host with the few services it needs and registers on a
// Registrar. Its routes go through the same middleware chain as every other
// route (CSRF, secure headers, metrics, the route table test).
//
// The surface is deliberately small and grows only when an extension needs
// it. It must not import anything under internal/.
package extension

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/audit"
	"github.com/nochaosio/nochaos/apps/services/internal/httpkit"
	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/password"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// AuthzHost is what the ingestion authz offers the code that builds its
// edition.Admission (bootstrap.Extensions.Admission). It is safe for
// concurrent use.
type AuthzHost interface {
	// DB is authz's PostgreSQL pool. Admission reads and writes only the
	// tables it owns (ingestion_admission) and reads tenants.
	DB() *pgxpool.Pool
	// Limits is the edition's Limits, the source of every allowance.
	Limits() edition.Limits
	// Inc adds one to a counter served on authz's /metrics.
	Inc(metric string, labels ...string)
	// Observe records seconds in a histogram served on authz's /metrics.
	Observe(metric string, seconds float64)
}

// API is an extension of the API server.
type API interface {
	// Name identifies the extension in logs and in the names of its jobs.
	// Lowercase letters, digits and dashes.
	Name() string
	// Register adds the extension's routes and jobs. The server calls it
	// once, before it serves the first request or starts any job.
	Register(h Host, r Registrar)
}

// Registrar is where an extension declares its routes and jobs.
type Registrar interface {
	// Public serves pattern (net/http ServeMux syntax, with the method:
	// "POST /api/contact") without a session: the handler authenticates
	// the caller itself, if at all. A pattern that collides with a platform
	// route makes the server panic at start, like any duplicate route.
	Public(pattern string, h http.HandlerFunc)
	// Authenticated serves pattern behind the platform's session check
	// (cookie, MCP or configuration key; membership, suspended accounts,
	// second factor, access profiles), and only to callers whose role in
	// the account is at least role (RoleViewer, RoleMember, RoleAdmin,
	// RoleOwner). The handler gets the checked Session.
	Authenticated(pattern, role string, h AuthenticatedHandler)
	// Job runs j in the background of every API replica, under the same
	// rules as the platform's own jobs (see Job).
	Job(j Job)
	// Me adds fields to GET /api/me for the caller: f's keys replace the
	// platform's, except "tenant", whose fields (a map) are added to the
	// account object. An error fails the request like any internal error.
	Me(f MeFields)
	// Usage adds fields to the "pool" object of GET /api/usage (and its
	// stream) for an account. An error fails the request.
	Usage(f UsageFields)
	// Verified runs f after an e-mail verification started an account
	// (edition.Accounts.Verified returned it), once that is committed.
	Verified(f func(ctx context.Context, tenant string))
	// Activated runs f once an account turned active (its stores answered),
	// before the platform opens its ingestion in Redis.
	Activated(f func(ctx context.Context, tenant string))
	// SessionCheck runs f on every authenticated request, right after the
	// session is read and before the platform's own checks; a non-zero code
	// refuses the request with msg (accounts the extension made may expire
	// and may only do a few writes).
	SessionCheck(f SessionCheck)
}

// SessionCheck may refuse an authenticated request: code 0 lets it go on.
type SessionCheck func(r *http.Request, s Session) (code int, msg string)

// MeFields are the fields an extension adds to GET /api/me.
type MeFields func(ctx context.Context, s Session) (map[string]any, error)

// UsageFields are the fields an extension adds to the pool of GET /api/usage.
type UsageFields func(ctx context.Context, tenant string) (map[string]any, error)

// Roles in an account, from the least to the most privileged.
const (
	RoleViewer = "viewer"
	RoleMember = "member"
	RoleAdmin  = "admin"
	RoleOwner  = "owner"
)

// Session is the caller of an Authenticated route, as the platform checked it.
type Session struct {
	UserID   string
	TenantID string // the account the session acts in
	Username string
	Role     string // the caller's role in TenantID, checked on this request
	ReadOnly bool   // a shared read-only user's session (always a viewer)
	MFA      bool   // opened with a second factor
}

// AuthenticatedHandler serves an Authenticated route.
type AuthenticatedHandler func(w http.ResponseWriter, r *http.Request, s Session)

// AuditTarget is what an audited action acted on.
type AuditTarget struct {
	Type, ID, Label string
}

// Job is a background loop. By default one pass runs per interval across
// all API replicas (a claim in Postgres), with a deadline.
type Job struct {
	// Name is unique per extension; the server prefixes it with the
	// extension's name in metrics and logs.
	Name string
	// Every is the interval between passes. Required.
	Every time.Duration
	// Timeout bounds one pass. Zero: the interval, at least 20 seconds.
	Timeout time.Duration
	// Exclusive passes also hold an advisory lock, so two never overlap,
	// even when one outlives its interval.
	Exclusive bool
	// Run is one pass. An error is counted and logged; the loop goes on.
	Run func(ctx context.Context) error
}

// Host is what the API offers an extension. It is safe for concurrent use.
type Host interface {
	// DB is the platform's PostgreSQL pool. An extension reads and writes
	// only the tables it owns (docs/editions.md).
	DB() *pgxpool.Pool
	// Logger is the API's structured logger.
	Logger() *slog.Logger
	// PublicURL is the portal's address, for links in e-mails.
	PublicURL() string
	// SendMail queues an e-mail on the API's bounded mail queue and returns
	// at once; a full queue drops the message and counts it.
	SendMail(to, subject, body string)
	// ClientIP is the caller's address, resolved like the API's own rate
	// limits do (CLIENT_IP_HEADER, trusted proxies, X-Forwarded-For hops).
	ClientIP(r *http.Request) string
	// Allow counts one event for (name, subject) in a fixed window and
	// reports whether the count is still within limit. It fails open when
	// Redis does not answer.
	Allow(ctx context.Context, name, subject string, limit int, window time.Duration) bool
	// Inc adds one to a counter served on the API's /metrics.
	Inc(metric string, labels ...string)
	// InternalError answers a failure the caller cannot fix the way the
	// platform does: 503 when a dependency is down, 404 for a malformed id,
	// otherwise 500, logging the cause.
	InternalError(w http.ResponseWriter, err error)
	// Redis is the platform's Redis client. An extension uses only the keys
	// it owns, plus the ones this package names (StorageKey).
	Redis() *redis.Client
	// SetTenantState mirrors an account's status and plan into Redis, where
	// authz and the router read them, and drops the API's cached status.
	SetTenantState(ctx context.Context, tenant, status, plan string) error
	// StartSession signs userID in to tenant on w (the session cookie).
	StartSession(ctx context.Context, w http.ResponseWriter, userID, tenant string) error
	// EndSessions signs userID out everywhere.
	EndSessions(ctx context.Context, userID string)
	// Audit records an action of the session's caller in the audit log.
	Audit(r *http.Request, s Session, action string, t AuditTarget, details map[string]any)
	// StoredPerDay is how many bytes each pool signal of tenant adds on
	// disk per day at its recent ingest rate, as the Usage page measures it
	// (received bytes over the measured compression). The Usage page's pool
	// is the edition's (edition.Quota.Pool).
	StoredPerDay(ctx context.Context, tenant string) (map[signals.Signal]float64, error)
	// CheckPassword reports whether password is the user's (a confirmation
	// before an irreversible action, such as deleting the account).
	CheckPassword(ctx context.Context, userID, password string) (bool, error)
	// PurgeTenantData deletes a removed (suspended or deleted) account's
	// data the platform holds: its rows in the platform's tables, its
	// objects (session recordings) and its Redis keys, its organization
	// name and an orphan owner's identity. Retryable. It answers
	// ErrPurgeIncomplete when the platform cannot prove the purge (no object
	// storage configured): the caller must not record it as purged.
	PurgeTenantData(ctx context.Context, tenant string) error
	// IngestURL is the address telemetry is sent to (shown in snippets).
	IngestURL() string
	// Session is the caller's session cookie, as signed in, without the
	// checks of an Authenticated route (whether a page already acts in an
	// account).
	Session(r *http.Request) (Session, bool)
	// Components probes the stores of tenant: what a new stack's
	// transition screen shows.
	Components(ctx context.Context, tenant string) []ComponentHealth
	// SetTenantDeadline gives tenant an absolute deadline: authz and the
	// tenant router refuse its ingestion after it. The accounts of the
	// account class (signals.AccountClass) are refused without one.
	SetTenantDeadline(ctx context.Context, tenant string, at time.Time) error
	// PutIngestKey makes plain an active ingestion key of tenant in env
	// (created when missing), mirrored to authz. Idempotent.
	PutIngestKey(ctx context.Context, tenant, env, plain string) error
	// ApplyConfig applies a configuration-as-code document (format yaml or
	// json; docs/config-as-code.md) to tenant as the platform itself: what
	// it names is created or updated, nothing else is touched.
	ApplyConfig(ctx context.Context, tenant, format, document string) error
	// EnsurePrivacyPolicy sets tenant's privacy policy (the PUT
	// /api/privacy document) when it has none; an existing one is kept.
	EnsurePrivacyPolicy(ctx context.Context, tenant string, policy json.RawMessage) error
	// PingHeartbeats records a ping now on tenant's heartbeats with these
	// slugs, as their ping URLs do.
	PingHeartbeats(ctx context.Context, tenant string, slugs []string) error
}

// ComponentHealth is one store of an account, as the platform probed it.
type ComponentHealth struct {
	Component string `json:"component"`
	Status    string `json:"status"` // ok, down, disabled
	LatencyMS int64  `json:"latency_ms"`
	Detail    string `json:"detail,omitempty"`
}

// NewAccount is an account an extension creates without a person's
// sign-up (store.NewAccount), such as a shared read-only account.
type NewAccount = store.NewAccount

// CreateAccount creates, in tx, an account with its owner (e-mail
// verified, no usable password), the owner's membership and its
// environments, and returns the owner's user id and the account id. The
// caller sets its own columns in the same transaction.
func CreateAccount(ctx context.Context, tx pgx.Tx, a NewAccount) (userID, tenant string, err error) {
	return store.CreateAccount(ctx, tx, a)
}

// SignUp is a person's sign-up (store.NewSignup): the owner (e-mail,
// username, password hash from HashPassword, the verification token mailed
// to them) and the organization (kind, name, plan id).
type SignUp = store.NewSignup

// CreateSignUp creates, in tx, a signed-up owner (e-mail not verified), the
// organization (pending), the membership, the default environment and a
// first ingestion key, and returns the owner's user id, the account id and
// the key. ErrDuplicate: the e-mail or username is taken. The caller
// validated the request (ValidUsername, ReservedUsername, ValidOrgName),
// sets its own columns and tells its Accounts in the same transaction.
func CreateSignUp(ctx context.Context, tx pgx.Tx, s SignUp) (userID, tenant, key string, err error) {
	u, t, plain, err := store.SignupTx(ctx, tx, s)
	return u.ID, t.ID, plain, err
}

// ErrDuplicate: the e-mail or username of a sign-up is taken.
var ErrDuplicate = store.ErrDuplicate

// ErrInvalidKind: an account kind other than personal or company.
var ErrInvalidKind = store.ErrInvalidKind

// ValidUsername reports whether a username has the allowed shape.
func ValidUsername(name string) bool { return store.ValidUsername(name) }

// ReservedUsername reports whether a username has a meaning in the platform.
func ReservedUsername(name string) bool { return store.ReservedUsername(name) }

// ValidOrgName accepts an organization name: 2 to 80 printable characters.
func ValidOrgName(name string) bool {
	if n := utf8.RuneCountInString(name); n < 2 || n > 80 {
		return false
	}
	for _, r := range name {
		if unicode.IsControl(r) || r == '<' || r == '>' {
			return false
		}
	}
	return true
}

// HashPassword checks a password's strength and hashes it like the
// platform does; the error is safe to show the caller.
func HashPassword(pw string) (string, error) { return password.Hash(pw) }

// RandomToken is a random hex token of n bytes (e-mail verification links).
func RandomToken(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// ErrPurgeIncomplete: Host.PurgeTenantData could not delete everything
// (no object storage to purge); retry later, do not record the purge.
var ErrPurgeIncomplete = errors.New("tenant data not fully purged: no object storage configured")

// RevokeCredentials revokes, in tx, every key that acts for tenant
// (ingestion, MCP and configuration keys): the fence of an account being
// deleted, in the deletion's own transaction.
func RevokeCredentials(ctx context.Context, tx pgx.Tx, tenant string) error {
	return store.RevokeCredentials(ctx, tx, tenant)
}

// Actor kinds of an AuditEvent written without a request.
const (
	AuditSystem  = "system"  // the platform itself: payment provider callbacks, jobs
	AuditSupport = "support" // an operator, through an admin command
)

// AuditEvent is an entry of the audit log written outside a request (a
// webhook, a job, an operator tool): Host.Audit covers the requests.
type AuditEvent struct {
	Tenant  string
	Actor   string // AuditSystem or AuditSupport
	Action  string // domain.verb, such as account.status_changed
	Target  AuditTarget
	Details map[string]any
}

// Execer is a pool, a connection or a transaction.
type Execer interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

// WriteAudit stores e in the audit log through db (in the caller's
// transaction when db is one), redacted and bounded like every audit row.
func WriteAudit(ctx context.Context, db Execer, e AuditEvent) error {
	return audit.Write(ctx, db, audit.Event{TenantID: e.Tenant, ActorKind: e.Actor, Action: e.Action,
		TargetType: e.Target.Type, TargetID: e.Target.ID, TargetLabel: e.Target.Label, Details: e.Details})
}

// ReadJSON decodes a JSON request body of at most 1 MiB into v, refusing
// unknown fields. The error is safe to show the caller.
func ReadJSON(r *http.Request, v any) error { return httpkit.ReadJSON(r, v) }

// WriteJSON answers v as JSON with code, never cached.
func WriteJSON(w http.ResponseWriter, code int, v any) { httpkit.WriteJSON(w, code, v) }

// WriteError answers {"error": msg} with code, the platform's error shape.
func WriteError(w http.ResponseWriter, code int, msg string) { httpkit.WriteError(w, code, msg) }

// StorageKey is the Redis hash {<signal>: bytes on disk} of a tenant. The
// cloud's usage-reporter writes it; the API's Usage page and the session
// storage quota read it.
func StorageKey(tenant string) string { return keys.Storage(tenant) }
