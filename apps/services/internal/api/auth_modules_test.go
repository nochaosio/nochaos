package api

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/open-feature/go-sdk/openfeature"
	"github.com/open-feature/go-sdk/openfeature/memprovider"
	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

func TestModuleFor(t *testing.T) {
	cases := map[string]features.Module{
		"/api/red/overview":          features.APM,
		"/api/red/services/checkout": features.APM,
		"/api/traces/search":         features.APM,
		"/api/servicemap":            features.APM,
		"/api/errors":                features.APM,
		"/api/errors/abc":            features.APM,
		"/jaeger/search":             features.APM,
		"/api/infra/hosts":           features.Infrastructure,
		"/api/schema/changes":        features.Schema,
		"/api/schema/changes/x/ack":  features.Schema,
		"/api/infra/kubernetes":      features.Infrastructure,
		"/api/events":                features.Events,
		"/api/events/search":         features.Events,
		"/api/alerts":                features.Alerts,
		"/api/alerts/summary":        features.Alerts,
		"/api/alerts/12/history":     features.Alerts,
		"/api/rum/vitals":            features.RUM,
		"/api/sessions":              features.RUM,
		"/api/sessions/abc":          features.RUM,
		"/api/sessions/abc/events":   features.Replay,
		"/api/sessions/abc/chunks/1": features.Replay,
		"/api/sessions/abc/share":    features.Replay,
		"/flow-lab/":                 features.Flow,
		"/flow-lab/canvas":           features.Flow,
		"/flow-lab/api/continuous":   features.Flow,
	}
	for path, want := range cases {
		if got, ok := moduleFor(path); !ok || got != want {
			t.Errorf("%s: got %q, %v; want %q", path, got, ok, want)
		}
	}
	// Core routes are never gated, including look-alike prefixes.
	for _, path := range []string{"/api/me", "/api/features", "/api/environments", "/api/tokens", "/api/usage", "/api/privacy", "/api/members", "/grafana/", "/api/errorsx", "/api/servicemapx", "/api/alertsx", "/api/sessionsx", "/api/public/sessions/tok", "/flowx"} {
		if m, ok := moduleFor(path); ok {
			t.Errorf("%s is core but maps to %q", path, m)
		}
	}
}

// gatedServer is a Server with a signed-in session and flags from memory.
func gatedServer(t *testing.T, flags map[string]memprovider.InMemoryFlag) (*Server, *http.Cookie) {
	t.Helper()
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	if err := openfeature.SetNamedProviderAndWait(t.Name(), memprovider.NewInMemoryProvider(flags)); err != nil {
		t.Fatal(err)
	}
	s := New(Config{Features: features.New(openfeature.NewClient(t.Name()), time.Minute)}, nil, rdb, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	s.roles = newRoleCache(func(context.Context, string, string) (string, error) { return store.RoleOwner, nil })
	s.subject = func(context.Context, Session) (features.Subject, error) {
		return features.Subject{Plan: "starter", Kind: "personal"}, nil
	}
	id := strings.Repeat("a", 64)
	mr.HSet(keys.Session(id), "user", "u1", "tenant", "t1", "username", "alice", "created", "0")
	return s, &http.Cookie{Name: cookieName, Value: id}
}

func off() memprovider.InMemoryFlag {
	return memprovider.InMemoryFlag{State: memprovider.Enabled, DefaultVariant: "off", Variants: map[string]any{"on": true, "off": false}}
}

func get(t *testing.T, h http.Handler, c *http.Cookie, path string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.AddCookie(c)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestDisabledModuleAnswers404(t *testing.T) {
	s, c := gatedServer(t, map[string]memprovider.InMemoryFlag{features.Infrastructure.Key(): off()})
	h := s.Handler()
	for _, path := range []string{"/api/infra/hosts", "/api/infra/kubernetes", "/api/infra/hosts/web-1"} {
		rec := get(t, h, c, path)
		if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), "turned off") {
			t.Fatalf("%s: %d %s", path, rec.Code, rec.Body)
		}
	}
}

func TestFeaturesEndpoint(t *testing.T) {
	s, c := gatedServer(t, map[string]memprovider.InMemoryFlag{
		features.Infrastructure.Key(): off(),
		features.Events.Key():         off(),
	})
	rec := get(t, s.Handler(), c, "/api/features")
	if rec.Code != http.StatusOK {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	var body struct{ Modules map[string]bool }
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	want := map[string]bool{"apm": true, "infrastructure": false, "logs": true, "metrics": true, "events": false, "alerts": true}
	for k, v := range want {
		if got, ok := body.Modules[k]; !ok || got != v {
			t.Errorf("%s = %v (present %v), want %v", k, got, ok, v)
		}
	}
}

func TestFeaturesNeedSession(t *testing.T) {
	s, _ := gatedServer(t, nil)
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/features", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous /api/features: %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/infra/hosts", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous gated route must stay 401, not leak the flag: %d", rec.Code)
	}
}

func TestNoProviderKeepsEveryModule(t *testing.T) {
	s := &Server{cfg: Config{}}
	set := s.modules(context.Background(), Session{TenantID: "t1"})
	for _, m := range features.All {
		if !set.On(m) {
			t.Fatalf("%s off without a provider", m)
		}
	}
}
