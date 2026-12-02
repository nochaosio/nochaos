//go:build integration

package api

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/authz"
	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/ids"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/internal/testedition"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/extension"
)

// Run with: DATABASE_URL=... REDIS_ADDR=... go test -tags integration ./internal/api/
func setupIntegration(t *testing.T) (*Server, *httptest.Server, *store.Store, *redis.Client) {
	t.Helper()
	return setupIntegrationWith(t)
}

// setupIntegrationWith is setupIntegration with API extensions.
func setupIntegrationWith(t *testing.T, exts ...extension.API) (*Server, *httptest.Server, *store.Store, *redis.Client) {
	t.Helper()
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
	// Every test signs in, resets and accepts from 127.0.0.1: rate limit
	// counters left by earlier tests (or runs) would refuse them with 429.
	if keys, err := rdb.Keys(ctx, "oop:rl:*").Result(); err == nil && len(keys) > 0 {
		rdb.Del(ctx, keys...)
	}
	// The cloud edition with test stand-ins for another edition's extension
	// points (internal/testedition): sign-ups start at verification, one
	// fixed quota for every account.
	st := &store.Store{DB: pool, Catalog: testedition.Catalog{}, Lifecycle: testedition.Accounts{}}
	startStore = st
	srv := New(Config{Edition: edition.Cloud, PublicSignup: true, Limits: testLimits, Catalog: testedition.Catalog{}, Accounts: testedition.Accounts{}, PublicURL: "http://portal", Extensions: append([]extension.API{&testedition.SignUp{}}, exts...)}, st, rdb, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(ts.Close)
	return srv, ts, st, rdb
}

type client struct {
	t    *testing.T
	base string
	http *http.Client
}

func newClient(t *testing.T, base string) *client {
	jar, _ := cookiejar.New(nil)
	return &client{t: t, base: base, http: &http.Client{Jar: jar}}
}

func (c *client) do(method, path string, body any, out any) int {
	c.t.Helper()
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, c.base+path, rd)
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	if out != nil {
		_ = json.Unmarshal(raw, out)
	}
	// A new account waits for its email to be verified; tests act as the
	// customer who clicks the link right away (testedition.Start).
	if method == "POST" && path == "/api/auth/signup" && resp.StatusCode == http.StatusCreated && startStore != nil {
		var s struct{ Tenant string }
		if json.Unmarshal(raw, &s) == nil && s.Tenant != "" {
			if err := testedition.Start(context.Background(), startStore.DB, s.Tenant); err != nil {
				c.t.Fatal("start account:", err)
			}
		}
	}
	return resp.StatusCode
}

// startStore is the store of the running integration server (setupIntegration).
var startStore *store.Store

// testLimits is the quota of the accounts in the cloud integration tests,
// the numbers of the starter plan the tests were written against (and of
// pro).
var testLimits = testedition.Limits{Q: testQuota("starter", 3, 2, 10, 60), ByPlan: map[string]edition.Quota{"pro": testQuota("pro", 8, 3, 30, 30)}}

func testQuota(plan string, members, envs, rules, minProbeS int) edition.Quota {
	return edition.Quota{Commercial: true, Plan: plan, PlanName: plan,
		Members: members, Environments: envs, AlertRules: rules, MaxProbes: max(rules, 5), MinProbeIntervalS: minProbeS,
		RetentionDays: map[edition.Signal]int{edition.Metrics: 30, edition.Traces: 15, edition.Logs: 15, edition.Events: 30, edition.Sessions: 30},
		RateLimitRPS:  1000, HourlySeries: 50000, DailySeries: 100000,
		RUM: edition.RUM{Replay: true, MaxSessionBytes: 16 << 20, MaxSessionHours: 4}}
}

func uniq() string { return ids.TenantID() }

func TestAccountTokenLifecycle(t *testing.T) {
	_, ts, st, rdb := setupIntegration(t)
	c := newClient(t, ts.URL)
	name := uniq()

	var signup struct{ Tenant, Token string }
	if code := c.do("POST", "/api/auth/signup", map[string]string{"email": name + "@example.com", "username": name, "password": "a-long-password"}, &signup); code != 201 {
		t.Fatalf("signup: %d", code)
	}
	if !ids.ValidTenantID(signup.Tenant) || !strings.HasPrefix(signup.Token, "oop_") {
		t.Fatalf("bad signup response %+v", signup)
	}
	if code := c.do("POST", "/api/auth/signup", map[string]string{"email": name + "@example.com", "username": name + "x", "password": "a-long-password"}, nil); code != 409 {
		t.Fatalf("duplicate email: %d", code)
	}

	// authz sees the token, but the tenant is still provisioning -> 403.
	az := authz.New(authz.Config{Limits: testLimits, PathPrefix: "/check"}, rdb, metrics.New())
	check := func() int {
		req := httptest.NewRequest("POST", "/check/v1/traces", nil)
		req.Header.Set("Authorization", "Bearer "+signup.Token)
		rec := httptest.NewRecorder()
		az.ServeHTTP(rec, req)
		return rec.Code
	}
	if code := check(); code != 403 {
		t.Fatalf("provisioning tenant: authz %d", code)
	}
	ok, err := st.Activate(context.Background(), signup.Tenant)
	if err != nil || !ok {
		t.Fatal("activate", err)
	}
	if err := (newStateFor(rdb)).SetTenant(context.Background(), signup.Tenant, "active", "starter"); err != nil {
		t.Fatal(err)
	}
	time.Sleep(10 * time.Millisecond)
	az = authz.New(authz.Config{Limits: testLimits, PathPrefix: "/check"}, rdb, metrics.New()) // fresh cache
	if code := check(); code != 200 {
		t.Fatalf("active tenant: authz %d", code)
	}

	var me map[string]any
	if code := c.do("GET", "/api/me", nil, &me); code != 200 || me["namespace"] != "t-"+signup.Tenant {
		t.Fatalf("me: %d %v", code, me)
	}

	// Up to 3 active tokens.
	var toks []map[string]any
	c.do("GET", "/api/tokens", nil, &toks)
	if len(toks) != 1 {
		t.Fatalf("expected 1 token, got %d", len(toks))
	}
	for i := 0; i < 2; i++ {
		if code := c.do("POST", "/api/tokens", map[string]string{"environment": "production"}, nil); code != 201 {
			t.Fatalf("create token %d: %d", i, code)
		}
	}
	if code := c.do("POST", "/api/tokens", map[string]string{"environment": "production"}, nil); code != 409 {
		t.Fatalf("4th token in the same environment should fail: %d", code)
	}
	if code := c.do("POST", "/api/environments", map[string]string{"name": "qa"}, nil); code != 201 {
		t.Fatalf("create environment: %d", code)
	}
	if code := c.do("POST", "/api/tokens", map[string]string{"environment": "qa"}, nil); code != 201 {
		t.Fatalf("token in another environment: %d", code)
	}
	if code := c.do("POST", "/api/tokens", map[string]string{"environment": "nope"}, nil); code != 400 {
		t.Fatalf("unknown environment: %d", code)
	}
	if code := c.do("DELETE", "/api/environments/qa", nil, nil); code != 409 {
		t.Fatalf("environment with active keys must not be deleted: %d", code)
	}

	// Revoking the signup token blocks it in authz (pub/sub path).
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go az.Watch(ctx)
	time.Sleep(50 * time.Millisecond)
	c.do("GET", "/api/tokens", nil, &toks)
	var firstID string
	for _, tk := range toks {
		if strings.HasPrefix(signup.Token, tk["display"].(string)) {
			firstID = tk["id"].(string)
		}
	}
	start := time.Now()
	if code := c.do("DELETE", "/api/tokens/"+firstID, nil, nil); code != 204 {
		t.Fatalf("revoke: %d", code)
	}
	for check() != 401 {
		if time.Since(start) > 15*time.Second {
			t.Fatal("revoked token still accepted after 15 s")
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Logf("revocation effective after %s", time.Since(start).Round(time.Millisecond))

	// Session isolation: a second user never sees the first one's tokens.
	c2 := newClient(t, ts.URL)
	n2 := uniq()
	c2.do("POST", "/api/auth/signup", map[string]string{"email": n2 + "@example.com", "username": n2, "password": "a-long-password"}, nil)
	if code := c2.do("DELETE", "/api/tokens/"+toks[0]["id"].(string), nil, nil); code != 404 {
		t.Fatalf("cross-tenant revoke should be 404, got %d", code)
	}

	// Logout drops the session.
	c.do("POST", "/api/auth/logout", map[string]string{}, nil)
	if code := c.do("GET", "/api/me", nil, nil); code != 401 {
		t.Fatalf("after logout: %d", code)
	}
	// Login by username works, wrong password does not.
	if code := c.do("POST", "/api/auth/login", map[string]string{"login": name, "password": "wrong-password"}, nil); code != 401 {
		t.Fatalf("wrong password: %d", code)
	}
	if code := c.do("POST", "/api/auth/login", map[string]string{"login": name, "password": "a-long-password"}, nil); code != 200 {
		t.Fatalf("login: %d", code)
	}
}

func TestErrorGroupsAreTenantScoped(t *testing.T) {
	_, ts, st, _ := setupIntegration(t)
	ctx := context.Background()
	c := newClient(t, ts.URL)
	n := uniq()
	var signup struct{ Tenant string }
	c.do("POST", "/api/auth/signup", map[string]string{"email": n + "@example.com", "username": n, "password": "a-long-password"}, &signup)
	other := uniq() // another tenant's group must never show up
	for _, tn := range []string{signup.Tenant, other} {
		if _, err := st.DB.Exec(ctx, `INSERT INTO error_groups (tenant_id, fingerprint, environment, service, operation, error_type, message, first_seen, last_seen, total)
			VALUES ($1, $2, 'production', 'payment', 'POST /charge', 'PaymentDeclined', 'card declined for order A-<n>', now(), now(), 3)`, tn, "fp"+tn); err != nil {
			t.Fatal(err)
		}
		if _, err := st.DB.Exec(ctx, `INSERT INTO error_minutes (tenant_id, fingerprint, minute, count) VALUES ($1, $2, date_trunc('minute', now()), 3)`, tn, "fp"+tn); err != nil {
			t.Fatal(err)
		}
		// The job restarted without state: 4 more errors in an older minute
		// while its running total starts over (stays 3). The total must count them.
		if _, err := st.DB.Exec(ctx, `INSERT INTO error_minutes (tenant_id, fingerprint, minute, count) VALUES ($1, $2, date_trunc('minute', now()) - interval '10 minutes', 4)`, tn, "fp"+tn); err != nil {
			t.Fatal(err)
		}
	}
	var groups []map[string]any
	if code := c.do("GET", "/api/errors?range=1h", nil, &groups); code != 200 || len(groups) != 1 || groups[0]["in_range"].(float64) != 7 {
		t.Fatalf("errors: %d %v", code, groups)
	}
	if groups[0]["total"].(float64) != 7 {
		t.Fatalf("total must never be below the stored minutes (7): %v", groups[0]["total"])
	}
	var one map[string]any
	if code := c.do("GET", "/api/errors/fp"+signup.Tenant, nil, &one); code != 200 || one["total"].(float64) != 7 {
		t.Fatalf("error detail total: %d %v", code, one["total"])
	}
	if code := c.do("GET", "/api/errors/fp"+other, nil, nil); code != 404 {
		t.Fatalf("another tenant's error group must be 404, got %d", code)
	}
}
