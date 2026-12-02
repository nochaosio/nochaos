//go:build integration

package api

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"
	"go.opentelemetry.io/collector/pdata/ptrace"

	"github.com/nochaosio/nochaos/apps/services/internal/authz"
	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/ids"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

// setupCommunity starts a community API on a database of its own: the first
// run only exists while an installation has no organization, and the other
// suites share DATABASE_URL with many accounts.
func setupCommunity(t *testing.T) (*Server, *httptest.Server, *store.Store, *redis.Client) {
	t.Helper()
	ctx := context.Background()
	base := os.Getenv("DATABASE_URL")
	admin, err := pgx.Connect(ctx, base)
	if err != nil {
		t.Skip("no postgres:", err)
	}
	name := "community_" + ids.TenantID()
	// nosemgrep: go.lang.security.audit.sqli.pgx-sqli.pgx-sqli -- quoted identifier, generated name
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+pgx.Identifier{name}.Sanitize()); err != nil {
		t.Fatal(err)
	}
	u, _ := url.Parse(base)
	u.Path = "/" + name
	pool, err := db.Connect(ctx, u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		pool.Close()
		_, _ = admin.Exec(context.Background(), "DROP DATABASE IF EXISTS "+pgx.Identifier{name}.Sanitize()+" WITH (FORCE)") // nosemgrep: go.lang.security.audit.sqli.pgx-sqli.pgx-sqli -- quoted identifier, generated name
		admin.Close(context.Background())
	})
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	rdb := redis.NewClient(&redis.Options{Addr: os.Getenv("REDIS_ADDR")})
	st := &store.Store{DB: pool}
	srv := New(Config{PublicURL: "http://portal"}, st, rdb, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(ts.Close)
	return srv, ts, srv.store, rdb
}

func TestCommunityFirstRun(t *testing.T) {
	srv, ts, _, rdb := setupCommunity(t)
	mails := &captureMailer{msgs: map[string]string{}}
	srv.mailer = mails
	anon := newClient(t, ts.URL)

	var status struct {
		Edition  string
		Required bool
		Signup   bool
	}
	if code := anon.do("GET", "/api/setup", nil, &status); code != 200 || status.Edition != "community" || !status.Required || status.Signup {
		t.Fatalf("setup status before the first run: %d %+v", code, status)
	}
	// Sign-up is closed from the start: only the first run creates the organization.
	if code := anon.do("POST", "/api/auth/signup", map[string]string{"email": "x@example.com", "username": "xavier", "password": "a-long-password"}, nil); code != 403 {
		t.Fatalf("sign-up in the community edition: %d, want 403", code)
	}

	admin := newClient(t, ts.URL)
	req := map[string]string{"organization": "Acme Ops", "email": "root@example.com", "username": "rootadmin", "password": "a-long-password"}
	if code := admin.do("POST", "/api/setup", map[string]string{"organization": "Acme", "email": "bad", "username": "rootadmin", "password": "a-long-password"}, nil); code != 400 {
		t.Fatalf("invalid first run: %d", code)
	}
	if code := admin.do("POST", "/api/setup", req, nil); code != 201 {
		t.Fatalf("first run: %d", code)
	}
	// Once only, whoever asks.
	if code := anon.do("POST", "/api/setup", map[string]string{"organization": "Other", "email": "o@example.com", "username": "other", "password": "a-long-password"}, nil); code != 409 {
		t.Fatalf("second first run: %d, want 409", code)
	}
	if code := anon.do("GET", "/api/setup", nil, &status); code != 200 || status.Required {
		t.Fatalf("setup status after the first run: %+v", status)
	}

	// The admin is signed in to an empty, active organization of the community edition.
	var me map[string]any
	if code := admin.do("GET", "/api/me", nil, &me); code != 200 {
		t.Fatalf("me: %d", code)
	}
	tenant := me["tenant"].(map[string]any)
	if me["edition"] != "community" || me["role"] != "owner" || tenant["status"] != "active" || tenant["org_name"] != "Acme Ops" || me["plan"] != nil {
		t.Fatalf("me after the first run: edition=%v role=%v tenant=%v plan=%v", me["edition"], me["role"], tenant, me["plan"])
	}
	if lim := me["limits"].(map[string]any); lim["commercial"] != false || lim["max_members"].(float64) != 0 || lim["max_environments"].(float64) != 100 {
		t.Fatalf("community limits: %v", lim)
	}
	// Signing in again works with the password chosen in the first run.
	again := newClient(t, ts.URL)
	if code := again.do("POST", "/api/auth/login", map[string]string{"login": "rootadmin", "password": "a-long-password"}, nil); code != 200 {
		t.Fatalf("admin sign-in: %d", code)
	}

	// Only the platform's routes (testdata/routes.community.golden): an
	// unknown API path is 404.
	if code := admin.do("POST", "/api/no-such-route", map[string]any{}, nil); code != 404 {
		t.Errorf("unknown route in the community edition: %d, want 404", code)
	}

	// No limit on environments and members.
	for i := 0; i < 4; i++ {
		if code := admin.do("POST", "/api/environments", map[string]string{"name": fmt.Sprintf("env-%d", i)}, nil); code != 201 {
			t.Fatalf("environment %d: %d", i, code)
		}
	}
	for i := 0; i < 4; i++ {
		if code := admin.do("POST", "/api/members/invitations", map[string]string{"email": fmt.Sprintf("m%d@example.com", i), "role": "member"}, nil); code != 201 {
			t.Fatalf("invitation %d: %d", i, code)
		}
	}
	// An invited person joins with the link from the e-mail.
	member := newClient(t, ts.URL)
	token := mails.token(t, "m0@example.com")
	if code := member.do("POST", "/api/invitations/accept", map[string]string{"token": token, "username": "member0", "password": "a-long-password"}, nil); code != 201 {
		t.Fatalf("accept invitation: %d", code)
	}
	if code := member.do("GET", "/api/me", nil, &me); code != 200 || me["role"] != "member" {
		t.Fatalf("member me: %d %v", code, me["role"])
	}

	// Ingestion: the first key ingests at once (fixed stores, no admission by plan).
	var toks []store.Token
	_ = admin.do("GET", "/api/tokens", nil, &toks)
	var created struct{ Plain string }
	if code := admin.do("POST", "/api/tokens", map[string]string{"environment": "production"}, &created); code != 201 || created.Plain == "" {
		t.Fatalf("create key: %d", code)
	}
	az := authz.New(authz.Config{PathPrefix: "/check", CheckPayload: true, Limits: srv.cfg.Limits}, rdb, metrics.New())
	traces := ptrace.NewTraces()
	traces.ResourceSpans().AppendEmpty().ScopeSpans().AppendEmpty().Spans().AppendEmpty().SetName("op")
	body, _ := (&ptrace.ProtoMarshaler{}).MarshalTraces(traces)
	check := httptest.NewRequest("POST", "/check/v1/traces", bytes.NewReader(body))
	check.Header.Set("Authorization", "Bearer "+created.Plain)
	check.Header.Set("Content-Type", "application/x-protobuf")
	rec := httptest.NewRecorder()
	az.ServeHTTP(rec, check)
	if rec.Code != http.StatusOK || rec.Header().Get(authz.HeaderTenant) != tenant["id"] {
		t.Fatalf("community ingestion: %d %s", rec.Code, rec.Body)
	}
}

// TestCommunityHeadlessSetup: ADMIN_EMAIL creates the organization once.
func TestCommunityHeadlessSetup(t *testing.T) {
	srv, ts, _, _ := setupCommunity(t)
	ctx := context.Background()
	created, err := srv.SetupAdmin(ctx, "", "ops@example.com", "opsadmin", "a-long-password")
	if err != nil || !created {
		t.Fatalf("headless setup: %v %v", created, err)
	}
	created, err = srv.SetupAdmin(ctx, "", "ops@example.com", "opsadmin", "a-long-password")
	if err != nil || created {
		t.Fatalf("headless setup on a set-up installation: %v %v", created, err)
	}
	c := newClient(t, ts.URL)
	if code := c.do("POST", "/api/auth/login", map[string]string{"login": "ops@example.com", "password": "a-long-password"}, nil); code != 200 {
		t.Fatalf("sign-in of the headless admin: %d", code)
	}
	var me map[string]any
	c.do("GET", "/api/me", nil, &me)
	if me["edition"] != edition.Community.String() || me["tenant"].(map[string]any)["org_name"] != "opsadmin" {
		t.Fatalf("headless organization: %v", me)
	}
}
