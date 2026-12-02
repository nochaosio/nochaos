//go:build integration

package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/ids"
	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/objstore"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/internal/testedition"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/extension"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// authedExtension declares one route per role and keeps the Host.
type authedExtension struct {
	host     extension.Host
	seen     chan extension.Session
	verified chan string
}

func (a *authedExtension) Name() string { return "authed" }

func (a *authedExtension) Register(h extension.Host, r extension.Registrar) {
	a.host = h
	answer := func(w http.ResponseWriter, _ *http.Request, s extension.Session) {
		a.seen <- s
		extension.WriteJSON(w, http.StatusOK, map[string]string{"tenant": s.TenantID, "role": s.Role})
	}
	r.Authenticated("GET /api/ext/view", extension.RoleViewer, answer)
	r.Authenticated("POST /api/ext/items/{id}/close", extension.RoleOwner, answer)
	r.Authenticated("POST /api/ext/note", extension.RoleViewer, answer) // a write open to viewers
	r.Me(func(_ context.Context, s extension.Session) (map[string]any, error) {
		return map[string]any{"plan": map[string]string{"id": "ext-" + s.TenantID}, "ext_role": s.Role}, nil
	})
	r.Verified(func(_ context.Context, tenant string) { a.verified <- tenant })
}

// The authenticated extension routes (pkg/extension): the platform's session
// check, the role the extension declared (wildcards included, also below
// the platform's default for a write), the checked Session, and the Host's
// account services (tenant state mirror, sessions, audit).
func TestExtensionAuthenticatedRoutesAndHost(t *testing.T) {
	ctx := context.Background()
	pool, err := db.Connect(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		t.Skip("no postgres:", err)
	}
	t.Cleanup(pool.Close)
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	rdb := redis.NewClient(&redis.Options{Addr: os.Getenv("REDIS_ADDR")})
	ext := &authedExtension{seen: make(chan extension.Session, 4), verified: make(chan string, 4)}
	st := &store.Store{DB: pool, Catalog: testedition.Catalog{}, Lifecycle: testedition.Accounts{}}
	startStore = st // signupClient starts the account through it
	srv := New(Config{Edition: edition.Cloud, PublicSignup: true, Catalog: testedition.Catalog{}, Accounts: testedition.Accounts{}, PublicURL: "http://portal",
		Extensions: []extension.API{&testedition.SignUp{}, ext}}, st, rdb, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(ts.Close)

	if code := newClient(t, ts.URL).do("GET", "/api/ext/view", nil, nil); code != http.StatusUnauthorized {
		t.Fatalf("no session: %d", code)
	}
	owner, tenant := signupClient(t, ts.URL)
	if code := owner.do("POST", "/api/ext/items/abc/close", map[string]string{}, nil); code != http.StatusOK {
		t.Fatalf("owner on an owner route: %d", code)
	}
	if s := <-ext.seen; s.TenantID != tenant || s.Role != extension.RoleOwner || s.UserID == "" {
		t.Fatalf("session handed to the extension: %+v", s)
	}

	// A viewer: refused on the owner route, admitted where viewers may write.
	viewer, vtenant := signupClient(t, ts.URL)
	if _, err := pool.Exec(ctx, `UPDATE memberships SET role='viewer' WHERE tenant_id=$1`, vtenant); err != nil {
		t.Fatal(err)
	}
	if code := viewer.do("POST", "/api/ext/items/abc/close", map[string]string{}, nil); code != http.StatusForbidden {
		t.Fatalf("viewer on an owner route: %d", code)
	}
	if code := viewer.do("POST", "/api/ext/note", map[string]string{}, nil); code != http.StatusOK {
		t.Fatalf("viewer on a viewer write: %d", code)
	}
	if s := <-ext.seen; s.Role != extension.RoleViewer {
		t.Fatalf("viewer session: %+v", s)
	}

	// Host: the tenant state mirror, sessions and the audit log.
	if err := ext.host.SetTenantState(ctx, tenant, store.StatusActive, "pro"); err != nil {
		t.Fatal(err)
	}
	if plan, _ := rdb.Get(ctx, keys.TenantPlan(tenant)).Result(); plan != "pro" {
		t.Fatalf("tenant plan mirrored: %q", plan)
	}
	tn, err := st.Tenant(ctx, tenant)
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	if err := ext.host.StartSession(ctx, rec, tn.UserID, tenant); err != nil {
		t.Fatal(err)
	}
	if c := rec.Header().Get("Set-Cookie"); !strings.Contains(c, cookieName+"=") || !strings.Contains(c, "HttpOnly") {
		t.Fatalf("session cookie: %q", c)
	}
	if n, _ := rdb.SCard(ctx, keys.UserSessions(tn.UserID)).Result(); n < 2 {
		t.Fatalf("sessions of the user: %d", n)
	}
	req := httptest.NewRequest("POST", "/api/ext/items/abc/close", nil)
	ext.host.Audit(req, extension.Session{UserID: tn.UserID, TenantID: tenant, Role: extension.RoleOwner}, "ext.closed", extension.AuditTarget{Type: "item", ID: "abc"}, nil)
	var audited int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM audit_events WHERE tenant_id=$1 AND action='ext.closed'`, tenant).Scan(&audited); err != nil || audited != 1 {
		t.Fatalf("audit event: %d %v", audited, err)
	}
	// Fields an extension adds to /api/me replace the platform's.
	var me map[string]any
	if code := owner.do("GET", "/api/me", nil, &me); code != http.StatusOK {
		t.Fatalf("me: %d", code)
	}
	if p, _ := me["plan"].(map[string]any); p["id"] != "ext-"+tenant || me["ext_role"] != extension.RoleOwner || me["limits"] == nil {
		t.Fatalf("me with the extension's fields: %v", me)
	}
	// What the Usage page measures, for the cloud's pool allocator.
	if _, err := pool.Exec(ctx, `INSERT INTO usage_day (tenant_id, day, signal, bytes, items) VALUES ($1, (now() AT TIME ZONE 'UTC')::date, 'logs', 7000000, 1)`, tenant); err != nil {
		t.Fatal(err)
	}
	rates, err := ext.host.StoredPerDay(ctx, tenant)
	if err != nil || rates["logs"] != 7000000.0/defaultCompression {
		t.Fatalf("stored per day: %v %v", rates, err)
	}
	// An audit event without a request (webhooks, jobs, operator tools).
	if err := extension.WriteAudit(ctx, pool, extension.AuditEvent{Tenant: tenant, Actor: extension.AuditSystem, Action: "ext.webhook",
		Target: extension.AuditTarget{Type: "item", ID: "abc"}, Details: map[string]any{"n": 1}}); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM audit_events WHERE tenant_id=$1 AND action='ext.webhook' AND actor_kind='system'`, tenant).Scan(&audited); err != nil || audited != 1 {
		t.Fatalf("system audit event: %d %v", audited, err)
	}
	ext.host.EndSessions(ctx, tn.UserID)
	if code := owner.do("GET", "/api/ext/view", nil, nil); code != http.StatusUnauthorized {
		t.Fatalf("after EndSessions: %d", code)
	}
}

// Registrar.Verified runs after a verification started an account, once.
func TestExtensionVerifiedHook(t *testing.T) {
	srvExt := &authedExtension{seen: make(chan extension.Session, 1), verified: make(chan string, 2)}
	_, ts, st, _ := setupIntegrationWith(t, srvExt)
	c := newClient(t, ts.URL)
	name := "vh" + uniq()
	var out struct{ Tenant string }
	prev := startStore
	startStore = nil // this test verifies through the e-mail link instead
	defer func() { startStore = prev }()
	if code := c.do("POST", "/api/auth/signup", map[string]string{"email": name + "@example.com", "username": name, "password": "a-long-password"}, &out); code != http.StatusCreated {
		t.Fatalf("signup: %d", code)
	}
	if _, err := st.DB.Exec(context.Background(), `UPDATE users SET verify_token=$2 WHERE id=(SELECT user_id FROM tenants WHERE id=$1)`, out.Tenant, store.HashSecret("tok-"+name)); err != nil {
		t.Fatal(err)
	}
	if code := c.do("POST", "/api/auth/verify", map[string]string{"token": "tok-" + name}, nil); code != http.StatusNoContent {
		t.Fatalf("verify: %d", code)
	}
	select {
	case got := <-srvExt.verified:
		if got != out.Tenant {
			t.Fatalf("verified hook for %s, want %s", got, out.Tenant)
		}
	default:
		t.Fatal("the Verified hook did not run")
	}
}

// The platform's side of deleting an account (pkg/extension): the deletion
// fence revokes every key in the caller's transaction, the password check,
// and the purge of the platform's own data (rows, objects, Redis keys) of
// that account only, refused while the account is live or without object
// storage to prove it.
func TestExtensionDeletionHooks(t *testing.T) {
	srvExt := &authedExtension{seen: make(chan extension.Session, 1), verified: make(chan string, 1)}
	srv, ts, st, rdb := setupIntegrationWith(t, srvExt)
	ctx := context.Background()
	_, tenant := signupClient(t, ts.URL)
	_, other := signupClient(t, ts.URL)
	tn, _ := st.Tenant(ctx, tenant)
	h := srvExt.host

	if ok, err := h.CheckPassword(ctx, tn.UserID, "a-long-password"); err != nil || !ok {
		t.Fatalf("right password: %v %v", ok, err)
	}
	if ok, err := h.CheckPassword(ctx, tn.UserID, "wrong"); err != nil || ok {
		t.Fatalf("wrong password: %v %v", ok, err)
	}
	if err := pgx.BeginFunc(ctx, st.DB, func(tx pgx.Tx) error { return extension.RevokeCredentials(ctx, tx, tenant) }); err != nil {
		t.Fatal(err)
	}
	var live int
	if err := st.DB.QueryRow(ctx, `SELECT count(*) FROM ingest_tokens WHERE tenant_id=$1 AND revoked_at IS NULL`, tenant).Scan(&live); err != nil || live != 0 {
		t.Fatalf("keys left after the fence: %d %v", live, err)
	}

	objects := objstore.NewMemory()
	for _, id := range []string{tenant, other} {
		if _, err := st.DB.Exec(ctx, `INSERT INTO usage_day(tenant_id,signal,day,bytes,items) VALUES($1,'logs',current_date,123,1)`, id); err != nil {
			t.Fatal(err)
		}
		_, _ = objects.PutChunk(ctx, objstore.TenantPrefix(id)+"sample", []byte(`[]`), objstore.ChunkMeta{})
		rdb.HSet(ctx, keys.Storage(id), "logs", "1")
	}
	if err := h.PurgeTenantData(ctx, tenant); !errors.Is(err, store.ErrTenantInactive) && !errors.Is(err, extension.ErrPurgeIncomplete) {
		t.Fatalf("a live account must not be purged: %v", err)
	}
	if _, err := st.DB.Exec(ctx, `UPDATE tenants SET status='suspended' WHERE id=$1`, tenant); err != nil {
		t.Fatal(err)
	}
	if err := h.PurgeTenantData(ctx, tenant); !errors.Is(err, extension.ErrPurgeIncomplete) {
		t.Fatalf("without object storage: %v", err)
	}
	srv.objects = objects
	for i := 0; i < 2; i++ { // retryable
		if err := h.PurgeTenantData(ctx, tenant); err != nil {
			t.Fatal(err)
		}
	}
	if k := objects.Keys(); len(k) != 1 || k[0] != objstore.TenantPrefix(other)+"sample" {
		t.Fatalf("objects left: %v", k)
	}
	for id, want := range map[string]int{tenant: 0, other: 1} {
		var n int
		if err := st.DB.QueryRow(ctx, `SELECT count(*) FROM usage_day WHERE tenant_id=$1`, id).Scan(&n); err != nil || n != want {
			t.Fatalf("usage rows of %s: %d (want %d) %v", id, n, want, err)
		}
		if got, _ := rdb.Exists(ctx, keys.Storage(id)).Result(); int(got) != want {
			t.Fatalf("storage key of %s: %d (want %d)", id, got, want)
		}
	}
	var org string
	if err := st.DB.QueryRow(ctx, `SELECT org_name FROM tenants WHERE id=$1`, tenant).Scan(&org); err != nil || org != "" {
		t.Fatalf("organization name kept: %q %v", org, err)
	}
}

// hookExtension refuses the requests of the accounts it blocks and records
// the accounts that turned active.
type hookExtension struct {
	host      extension.Host
	blocked   sync.Map
	activated chan string
}

func (*hookExtension) Name() string { return "hooks" }
func (x *hookExtension) Register(h extension.Host, r extension.Registrar) {
	x.host = h
	r.SessionCheck(func(_ *http.Request, s extension.Session) (int, string) {
		if _, ok := x.blocked.Load(s.TenantID); ok {
			return http.StatusTeapot, "blocked by the extension"
		}
		return 0, ""
	})
	r.Activated(func(_ context.Context, tenant string) { x.activated <- tenant })
}

// The account services of pkg/extension an edition's own accounts use:
// CreateAccount (an account of the class in the caller's transaction, a
// shared read-only user), SessionCheck and Activated, Session, Components,
// SetTenantDeadline, PutIngestKey, ApplyConfig, EnsurePrivacyPolicy,
// PingHeartbeats and IngestURL.
func TestExtensionAccountHooks(t *testing.T) {
	x := &hookExtension{activated: make(chan string, 4)}
	srv, ts, st, rdb := setupIntegrationWith(t, x)
	ctx := context.Background()
	h := x.host

	// Without an account class there is no account of the class.
	err := pgx.BeginFunc(ctx, st.DB, func(tx pgx.Tx) error {
		_, _, err := extension.CreateAccount(ctx, tx, extension.NewAccount{Class: true, Plan: "starter"})
		return err
	})
	if !errors.Is(err, ids.ErrNoClass) {
		t.Fatalf("an account of the class without a class: %v", err)
	}
	signals.SetClass(signals.AccountClass{Prefix: "zz"})
	t.Cleanup(func() { signals.SetClass(signals.AccountClass{}) })
	// An account without sign-up, made in the caller's transaction.
	var user, tmp string
	err = pgx.BeginFunc(ctx, st.DB, func(tx pgx.Tx) error {
		var err error
		user, tmp, err = extension.CreateAccount(ctx, tx, extension.NewAccount{Class: true, Plan: "starter"})
		return err
	})
	if err != nil || !signals.InClass(tmp) || user == "" {
		t.Fatalf("account of the class: %q %q %v", user, tmp, err)
	}
	tn, err := st.Tenant(ctx, tmp)
	if err != nil || tn.Status != store.StatusProvisioning || tn.PlanID != "starter" {
		t.Fatalf("created account: %+v %v", tn, err)
	}
	// Activation runs the Activated hooks.
	if ok, err := st.Activate(ctx, tmp); err != nil || !ok {
		t.Fatal(ok, err)
	}
	srv.activated(ctx, tmp)
	if got := <-x.activated; got != tmp {
		t.Fatalf("activated hook: %s", got)
	}
	// SessionCheck refuses the requests of an account it names.
	c, tenant := signupClient(t, ts.URL)
	if code := c.do("GET", "/api/me", nil, nil); code != http.StatusOK {
		t.Fatalf("me: %d", code)
	}
	x.blocked.Store(tenant, true)
	if code := c.do("GET", "/api/me", nil, nil); code != http.StatusTeapot {
		t.Fatalf("a request the extension refuses: %d", code)
	}
	x.blocked.Delete(tenant)
	// Session reads the cookie.
	req := httptest.NewRequest("GET", "/", nil)
	u, _ := url.Parse(ts.URL)
	for _, ck := range c.http.Jar.Cookies(u) {
		req.AddCookie(ck)
	}
	if s, ok := h.Session(req); !ok || s.TenantID != tenant {
		t.Fatalf("session of the cookie: %+v %v", s, ok)
	}
	if _, ok := h.Session(httptest.NewRequest("GET", "/", nil)); ok {
		t.Fatal("a session without a cookie")
	}
	if comps := h.Components(ctx, tenant); len(comps) == 0 {
		t.Fatal("no components probed")
	}
	if h.IngestURL() != srv.cfg.IngestURL {
		t.Fatalf("ingest URL: %q", h.IngestURL())
	}
	// A deadline authz and the router read.
	at := time.Now().Add(10 * time.Minute)
	if err := h.SetTenantDeadline(ctx, tmp, at); err != nil {
		t.Fatal(err)
	}
	if v, _ := rdb.Get(ctx, keys.TenantDeadline(tmp)).Int64(); v != at.UnixMilli() {
		t.Fatalf("deadline: %d", v)
	}
	// A shared read-only user: its sessions are viewers, even from a hash
	// written before the read-only field existed.
	var roUser, roTenant string
	if err := pgx.BeginFunc(ctx, st.DB, func(tx pgx.Tx) error {
		var err error
		roUser, roTenant, err = extension.CreateAccount(ctx, tx, extension.NewAccount{Username: "shared" + uniq(), ReadOnly: true, Plan: "starter", Status: store.StatusActive})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	if err := h.StartSession(ctx, rec, roUser, roTenant); err != nil {
		t.Fatal(err)
	}
	ck := rec.Result().Cookies()[0]
	call := func(method, path string) (int, string) {
		req, _ := http.NewRequest(method, ts.URL+path, strings.NewReader(`{"name":"x"}`))
		req.AddCookie(ck)
		req.Header.Set("Content-Type", "application/json")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(b)
	}
	if code, body := call("GET", "/api/me"); code != http.StatusOK || !strings.Contains(body, `"read_only":true`) {
		t.Fatalf("read-only me: %d %s", code, body)
	}
	if code, body := call("POST", "/api/environments"); code != http.StatusForbidden || !strings.Contains(body, "read-only") {
		t.Fatalf("read-only write: %d %s", code, body)
	}
	rdb.HDel(ctx, keys.Session(ck.Value), sessionReadOnly)
	if code, _ := call("POST", "/api/environments"); code != http.StatusForbidden {
		t.Fatalf("a session without the field must stay read-only: %d", code)
	}
	if v, _ := rdb.HGet(ctx, keys.Session(ck.Value), sessionReadOnly).Result(); v != "1" {
		t.Fatalf("the field is filled from the user: %q", v)
	}
	// A known ingestion key, idempotent, mirrored to authz.
	plain, hash, _ := tokensGenerate()
	for i := 0; i < 2; i++ {
		if err := h.PutIngestKey(ctx, tenant, "staging", plain); err != nil {
			t.Fatal(err)
		}
	}
	if v, _ := rdb.HGet(ctx, keys.Token(hash), "tenant").Result(); v != tenant {
		t.Fatalf("key mirrored to %q", v)
	}
	if err := h.PutIngestKey(ctx, tenant, "staging", "not-a-key"); err == nil {
		t.Fatal("a malformed key accepted")
	}
	// Configuration as code applied as the platform: idempotent by name.
	doc := "apiVersion: nochaos.io/v1\nkind: Dashboard\nmetadata:\n  name: ext-board\nspec:\n  title: Ext board\n  panels:\n    - id: up\n      title: Up\n      source: metrics\n      query: up\n      viz: number\n      width: 3\n"
	for i := 0; i < 2; i++ {
		if err := h.ApplyConfig(ctx, tenant, "yaml", doc); err != nil {
			t.Fatal(err)
		}
	}
	var boards int
	if err := st.DB.QueryRow(ctx, `SELECT count(*) FROM dashboards WHERE tenant_id=$1 AND title='Ext board'`, tenant).Scan(&boards); err != nil || boards != 1 {
		t.Fatalf("boards: %d %v", boards, err)
	}
	if err := h.ApplyConfig(ctx, tenant, "yaml", "kind: Nope\n"); err == nil {
		t.Fatal("an invalid document applied")
	}
	// A privacy policy set once.
	if err := h.EnsurePrivacyPolicy(ctx, tenant, json.RawMessage(`{"rules":[{"name":"email","detector":"email","action":"mask","enabled":true}]}`)); err != nil {
		t.Fatal(err)
	}
	if err := h.EnsurePrivacyPolicy(ctx, tenant, json.RawMessage(`{"rules":[]}`)); err != nil {
		t.Fatal(err)
	}
	var policy string
	if err := st.DB.QueryRow(ctx, `SELECT policy::text FROM privacy_policies WHERE tenant_id=$1`, tenant).Scan(&policy); err != nil || !strings.Contains(policy, "email") {
		t.Fatalf("policy kept: %s %v", policy, err)
	}
	// Heartbeat pings.
	hb := "apiVersion: nochaos.io/v1\nkind: Heartbeat\nmetadata:\n  name: ext-job\nspec:\n  name: Ext job\n  slug: ext-job\n  window_s: 120\n  severity: warning\n  enabled: true\n"
	if err := h.ApplyConfig(ctx, tenant, "yaml", hb); err != nil {
		t.Fatal(err)
	}
	if err := h.PingHeartbeats(ctx, tenant, []string{"ext-job"}); err != nil {
		t.Fatal(err)
	}
	var pinged bool
	if err := st.DB.QueryRow(ctx, `SELECT last_ping_at IS NOT NULL FROM heartbeats WHERE tenant_id=$1 AND slug='ext-job'`, tenant).Scan(&pinged); err != nil || !pinged {
		t.Fatalf("pinged: %v %v", pinged, err)
	}
}
