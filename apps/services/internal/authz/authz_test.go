package authz

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/state"
	"github.com/nochaosio/nochaos/apps/services/internal/tokens"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

type fixture struct {
	mr    *miniredis.Miniredis
	rdb   *redis.Client
	srv   *Server
	clock time.Time
	token string
	hash  string
}

func setup(t *testing.T) *fixture {
	t.Helper()
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr(), MaxRetries: -1})
	f := &fixture{mr: mr, rdb: rdb, clock: time.Unix(1_700_000_000, 0)}
	// A Starter-like rate guard: 200 requests/s (burst 400).
	f.srv = New(Config{Limits: edition.NoLimits{Guards: edition.Guards{RateLimitRPS: 200}}, PathPrefix: "/check"}, rdb, metrics.New())
	f.srv.now = func() time.Time { return f.clock }
	f.token, f.hash, _ = tokens.Generate()
	st := state.State{R: rdb}
	ctx := context.Background()
	if err := st.PutToken(ctx, f.hash, "abcdefgh", "staging"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetTenant(ctx, "abcdefgh", "active", "starter"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetEvents(ctx, "abcdefgh", true); err != nil {
		t.Fatal(err)
	}
	return f
}

func (f *fixture) call(path, auth string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/check"+path, nil)
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	rec := httptest.NewRecorder()
	f.srv.ServeHTTP(rec, req)
	return rec
}

func TestAllowsValidTokenOnAllPaths(t *testing.T) {
	f := setup(t)
	for _, p := range []string{"/v1/traces", "/v1/metrics", "/v1/logs", "/v1/events",
		"/opentelemetry.proto.collector.trace.v1.TraceService/Export",
		"/opentelemetry.proto.collector.metrics.v1.MetricsService/Export",
		"/opentelemetry.proto.collector.logs.v1.LogsService/Export"} {
		rec := f.call(p, "Bearer "+f.token)
		if rec.Code != 200 || rec.Header().Get(HeaderTenant) != "abcdefgh" || rec.Header().Get(HeaderEnv) != "staging" {
			t.Errorf("%s: code=%d tenant=%q", p, rec.Code, rec.Header().Get(HeaderTenant))
		}
	}
}

func TestRejections(t *testing.T) {
	f := setup(t)
	other, _, _ := tokens.Generate()
	cases := []struct {
		path, auth string
		code       int
	}{
		{"/v1/traces", "", 401},
		{"/v1/traces", "Bearer nope", 401},
		{"/v1/traces", "Bearer " + other, 401},
		{"/v1/profiles", "Bearer " + f.token, 403},
	}
	for _, c := range cases {
		if rec := f.call(c.path, c.auth); rec.Code != c.code {
			t.Errorf("%s %q: code=%d want %d", c.path, c.auth, rec.Code, c.code)
		}
	}
}

func TestRevocationIsImmediateWithPubSub(t *testing.T) {
	f := setup(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go f.srv.Watch(ctx)
	time.Sleep(50 * time.Millisecond) // let SUBSCRIBE register
	if rec := f.call("/v1/traces", "Bearer "+f.token); rec.Code != 200 {
		t.Fatalf("before revocation: %d", rec.Code)
	}
	if err := (state.State{R: f.rdb}).RevokeToken(ctx, f.hash); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if f.call("/v1/traces", "Bearer "+f.token).Code == 401 {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("revoked token still accepted despite pub/sub")
}

func TestRevocationWithoutPubSubWithinFreshTTL(t *testing.T) {
	f := setup(t)
	f.call("/v1/traces", "Bearer "+f.token) // warm the cache
	f.mr.Del(keys.Token(f.hash))            // revocation without pub/sub
	if f.call("/v1/traces", "Bearer "+f.token).Code != 200 {
		t.Fatal("fresh cache should hold until the TTL")
	}
	f.clock = f.clock.Add(6 * time.Second)
	if c := f.call("/v1/traces", "Bearer "+f.token).Code; c != 401 {
		t.Fatalf("after the 5 s TTL: %d", c)
	}
}

func TestTenantStatus(t *testing.T) {
	f := setup(t)
	st := state.State{R: f.rdb}
	want := map[string]int{"provisioning": 403, "suspended": 403, "deleted": 403, "grace": 200, "active": 200}
	for status, code := range want {
		_ = st.SetTenant(context.Background(), "abcdefgh", status, "starter")
		f.clock = f.clock.Add(6 * time.Second)
		if c := f.call("/v1/logs", "Bearer "+f.token).Code; c != code {
			t.Errorf("status %s: %d want %d", status, c, code)
		}
	}
}

func TestQuotaBlocksOnlyThatSignal(t *testing.T) {
	f := setup(t)
	f.mr.Set(keys.Quota("abcdefgh", "logs"), "storage")
	rec := f.call("/v1/logs", "Bearer "+f.token)
	if rec.Code != 429 || rec.Header().Get("Retry-After") != "300" {
		t.Fatalf("logs: %d %q", rec.Code, rec.Header().Get("Retry-After"))
	}
	if c := f.call("/v1/traces", "Bearer "+f.token).Code; c != 200 {
		t.Fatalf("traces should pass: %d", c)
	}
	f.mr.Del(keys.Quota("abcdefgh", "logs"))
	f.clock = f.clock.Add(6 * time.Second)
	if c := f.call("/v1/logs", "Bearer "+f.token).Code; c != 200 {
		t.Fatalf("after unblock: %d", c)
	}
}

func TestRedisOutageServesStaleThenFailsClosed(t *testing.T) {
	f := setup(t)
	f.call("/v1/traces", "Bearer "+f.token)
	f.mr.Close()
	f.clock = f.clock.Add(30 * time.Second)
	if c := f.call("/v1/traces", "Bearer "+f.token).Code; c != 200 {
		t.Fatalf("with Redis down for 30 s the cache should be used: %d", c)
	}
	f.clock = f.clock.Add(61 * time.Second)
	if c := f.call("/v1/traces", "Bearer "+f.token).Code; c != 503 {
		t.Fatalf("with Redis down for > 60 s it should fail closed: %d", c)
	}
}

func TestRateLimit(t *testing.T) {
	f := setup(t)
	// Starter: 200 req/s, burst 400. The 401st request at the same instant is denied.
	for i := 0; i < 400; i++ {
		if c := f.call("/v1/traces", "Bearer "+f.token).Code; c != 200 {
			t.Fatalf("req %d: %d", i, c)
		}
	}
	rec := f.call("/v1/traces", "Bearer "+f.token)
	if rec.Code != 429 || rec.Header().Get("Retry-After") != "1" {
		t.Fatalf("expected rate limit: %d", rec.Code)
	}
	f.clock = f.clock.Add(time.Second)
	if c := f.call("/v1/traces", "Bearer "+f.token).Code; c != 200 {
		t.Fatalf("after 1 s: %d", c)
	}
}

func TestEventsRequireOptIn(t *testing.T) {
	f := setup(t)
	_ = (state.State{R: f.rdb}).SetEvents(context.Background(), "abcdefgh", false)
	f.clock = f.clock.Add(6 * time.Second)
	if c := f.call("/v1/events", "Bearer "+f.token).Code; c != 403 {
		t.Fatalf("events disabled: %d", c)
	}
	if c := f.call("/v1/traces", "Bearer "+f.token).Code; c != 200 {
		t.Fatalf("traces unaffected: %d", c)
	}
}

func TestMissingStatusIsRetriable(t *testing.T) {
	f := setup(t)
	f.mr.Del(keys.TenantStatus("abcdefgh"))
	f.clock = f.clock.Add(6 * time.Second)
	if c := f.call("/v1/traces", "Bearer "+f.token).Code; c != 503 {
		t.Fatalf("missing status should be 503 (retriable), got %d", c)
	}
}

func TestQuotaChangeInvalidatesCache(t *testing.T) {
	f := setup(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go f.srv.Watch(ctx)
	time.Sleep(50 * time.Millisecond)
	if c := f.call("/v1/traces", "Bearer "+f.token).Code; c != 200 {
		t.Fatalf("before block: %d", c)
	}
	f.mr.Set(keys.Quota("abcdefgh", "traces"), "storage")
	f.mr.Publish(keys.ChanTenantChanged, "abcdefgh")
	deadline := time.Now().Add(2 * time.Second)
	for f.call("/v1/traces", "Bearer "+f.token).Code != 429 {
		if time.Now().After(deadline) {
			t.Fatal("quota block not visible despite pub/sub")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// Two live replicas split the Starter limit (burst 400 -> 200 here); a peer
// that stops beating drops out after peerTTL and the full limit comes back.
func TestRateLimitSplitsAcrossLivePeers(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	f.rdb.ZAdd(ctx, keys.AuthzPeers(), redis.Z{Score: float64(f.clock.Unix()), Member: "authz-other"})
	f.srv.beat(ctx, "authz-me")
	if n := f.srv.replicas(); n != 2 {
		t.Fatalf("peers = %d, want 2", n)
	}
	for i := 0; i < 200; i++ {
		if c := f.call("/v1/traces", "Bearer "+f.token).Code; c != 200 {
			t.Fatalf("req %d: %d", i, c)
		}
	}
	if c := f.call("/v1/traces", "Bearer "+f.token).Code; c != 429 {
		t.Fatalf("201st request with 2 peers: %d", c)
	}
	f.clock = f.clock.Add(peerTTL + time.Second)
	f.srv.beat(ctx, "authz-me")
	if n := f.srv.replicas(); n != 1 {
		t.Fatalf("after the other peer went quiet: %d, want 1", n)
	}
}

// Without Redis the configured replica count is used.
func TestPeersFallBackToConfig(t *testing.T) {
	f := setup(t)
	f.srv.cfg.Replicas = 3
	f.mr.Close()
	f.srv.beat(context.Background(), "authz-me")
	if n := f.srv.replicas(); n != 3 {
		t.Fatalf("replicas = %d, want 3", n)
	}
}

// Issue #95.6: an account that is not ingesting is refused at authz, before
// the gateways write to Kafka, with a message that says why; it never gets a
// 200 for data tenant-router would drop.
func TestInactiveTenantRefusedWithReason(t *testing.T) {
	f := setup(t)
	st := state.State{R: f.rdb}
	for status, want := range map[string]string{
		"suspended":    "account is suspended",
		"deleted":      "account was deleted",
		"provisioning": "still being provisioned",
		"expired":      "account is not active (expired)",
		"pending":      "confirm the account email",
	} {
		_ = st.SetTenant(context.Background(), "abcdefgh", status, "starter")
		f.clock = f.clock.Add(6 * time.Second)
		for _, p := range []string{"/v1/traces", "/v1/events", "/v1/rum/events",
			"/opentelemetry.proto.collector.logs.v1.LogsService/Export"} {
			rec := f.call(p, "Bearer "+f.token)
			if rec.Code != 403 || !strings.Contains(rec.Body.String(), want) {
				t.Errorf("status %s %s: %d %q, want 403 with %q", status, p, rec.Code, rec.Body.String(), want)
			}
		}
	}
}

// A suspension reaches authz through the tenant-changed notification, not
// only after the 5 s cache.
func TestSuspensionIsImmediateWithPubSub(t *testing.T) {
	f := setup(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go f.srv.Watch(ctx)
	time.Sleep(50 * time.Millisecond)
	if c := f.call("/v1/logs", "Bearer "+f.token).Code; c != 200 {
		t.Fatalf("active: %d", c)
	}
	if err := (state.State{R: f.rdb}).SetTenant(ctx, "abcdefgh", "suspended", "starter"); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if f.call("/v1/logs", "Bearer "+f.token).Code == 403 {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("suspended tenant still accepted despite pub/sub")
}
