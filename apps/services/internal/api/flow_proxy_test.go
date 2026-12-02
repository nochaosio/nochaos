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

// flowServer is a signed-in Server whose flow module is on and whose lab is url.
func flowServer(t *testing.T, flowURL string, on bool) (*Server, *http.Cookie) {
	t.Helper()
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	variant := "off"
	if on {
		variant = "on"
	}
	flags := map[string]memprovider.InMemoryFlag{features.Flow.Key(): {State: memprovider.Enabled, DefaultVariant: variant, Variants: map[string]any{"on": true, "off": false}}}
	if err := openfeature.SetNamedProviderAndWait(t.Name(), memprovider.NewInMemoryProvider(flags)); err != nil {
		t.Fatal(err)
	}
	s := New(Config{Features: features.New(openfeature.NewClient(t.Name()), time.Minute), FlowURL: flowURL}, nil, rdb, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	s.roles = newRoleCache(func(context.Context, string, string) (string, error) { return store.RoleOwner, nil })
	s.subject = func(context.Context, Session) (features.Subject, error) {
		return features.Subject{Plan: "starter", Kind: "personal"}, nil
	}
	id := strings.Repeat("b", 64)
	mr.HSet(keys.Session(id), "user", "u1", "tenant", "t1", "username", "alice", "created", "0")
	return s, &http.Cookie{Name: cookieName, Value: id}
}

// The flow module is one shared lab behind a prefix: the prefix is removed,
// the portal session never reaches it, and the page may only be framed by us.
func TestFlowProxyStripsPrefixAndSession(t *testing.T) {
	var got *http.Request
	lab := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r.Clone(r.Context())
		w.Header().Set("Content-Type", "text/html")
		w.Write([]byte("<!doctype html>flow"))
	}))
	defer lab.Close()
	s, cookie := flowServer(t, lab.URL, true)
	for path, want := range map[string]string{"/flow-lab/": "/", "/flow-lab/canvas": "/canvas", "/flow-lab/api/continuous": "/api/continuous"} {
		req := httptest.NewRequest(http.MethodGet, path+"?view=panels", nil)
		req.AddCookie(cookie)
		req.Header.Set("Origin", "http://app.localhost:18080")
		req.Header.Set("Authorization", "Bearer x")
		rec := httptest.NewRecorder()
		s.Handler().ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", path, rec.Code, rec.Body.String())
		}
		if got.URL.Path != want || got.URL.RawQuery != "view=panels" {
			t.Fatalf("%s forwarded as %s?%s, want %s", path, got.URL.Path, got.URL.RawQuery, want)
		}
		if got.Header.Get("Cookie") != "" || got.Header.Get("Origin") != "" || got.Header.Get("Authorization") != "" {
			t.Fatalf("%s leaked headers: %v", path, got.Header)
		}
		if rec.Header().Get("X-Frame-Options") != "SAMEORIGIN" || rec.Header().Get("Content-Security-Policy") != "frame-ancestors 'self'" {
			t.Fatalf("%s: frame headers %v", path, rec.Header())
		}
	}
}

func TestFlowProxyRequiresFlagAndConfiguration(t *testing.T) {
	s, cookie := flowServer(t, "", true)
	req := httptest.NewRequest(http.MethodGet, "/flow-lab/", nil)
	req.AddCookie(cookie)
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("unconfigured: %d", rec.Code)
	}
	s, cookie = flowServer(t, "http://flow.invalid:8787", false)
	req = httptest.NewRequest(http.MethodGet, "/flow-lab/canvas", nil)
	req.AddCookie(cookie)
	rec = httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("flag off: %d, want 404 like every switched-off module", rec.Code)
	}
	rec = httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/flow-lab/", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous: %d", rec.Code)
	}
}

// The lab's own framing headers never win: the portal must be able to frame
// it and nobody else. Bodies, content types and queries pass through; the
// Referer (a portal URL) does not.
func TestFlowProxyFramingAndBody(t *testing.T) {
	var got *http.Request
	var body string
	lab := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r.Clone(r.Context())
		b, _ := io.ReadAll(r.Body)
		body = string(b)
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'")
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusAccepted)
		w.Write([]byte(`{"phase":"running"}`))
	}))
	defer lab.Close()
	s, cookie := flowServer(t, lab.URL, true)
	req := httptest.NewRequest(http.MethodPost, "/flow-lab/api/capture?x=1", strings.NewReader(`{"env":"prod"}`))
	req.AddCookie(cookie)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Referer", "https://nochaos.io/flow")
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusAccepted || rec.Body.String() != `{"phase":"running"}` {
		t.Fatalf("got %d %s", rec.Code, rec.Body.String())
	}
	if got.Method != http.MethodPost || got.URL.Path != "/api/capture" || got.URL.RawQuery != "x=1" || body != `{"env":"prod"}` {
		t.Fatalf("forwarded %s %s?%s body %q", got.Method, got.URL.Path, got.URL.RawQuery, body)
	}
	if got.Header.Get("Content-Type") != "application/json" || got.Header.Get("Referer") != "" {
		t.Fatalf("forwarded headers %v", got.Header)
	}
	h := rec.Header()
	if h.Get("X-Frame-Options") != "SAMEORIGIN" || h.Get("Content-Security-Policy") != "frame-ancestors 'self'" || h.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("framing headers not enforced: %v", h)
	}
}

// FLOW_URL may carry a path: the lab path is appended to it.
func TestFlowProxyKeepsBasePath(t *testing.T) {
	var path string
	lab := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { path = r.URL.Path }))
	defer lab.Close()
	s, cookie := flowServer(t, lab.URL+"/lab/", true)
	req := httptest.NewRequest(http.MethodGet, "/flow-lab/canvas.js", nil)
	req.AddCookie(cookie)
	s.Handler().ServeHTTP(httptest.NewRecorder(), req)
	if path != "/lab/canvas.js" {
		t.Fatalf("forwarded to %q", path)
	}
}

// A lab that is down answers 502 with a message, not a hanging page.
func TestFlowProxyLabDown(t *testing.T) {
	lab := httptest.NewServer(http.NotFoundHandler())
	down := lab.URL
	lab.Close()
	s, cookie := flowServer(t, down, true)
	req := httptest.NewRequest(http.MethodGet, "/flow-lab/canvas", nil)
	req.AddCookie(cookie)
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusBadGateway || !strings.Contains(rec.Body.String(), "telemetry flow is not reachable") {
		t.Fatalf("lab down: %d %s", rec.Code, rec.Body.String())
	}
}

// The portal shows the menu entry from /api/features: it follows the flag.
func TestFlowFeatureState(t *testing.T) {
	for _, on := range []bool{true, false} {
		s, cookie := flowServer(t, "http://flow.invalid", on)
		req := httptest.NewRequest(http.MethodGet, "/api/features", nil)
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		s.Handler().ServeHTTP(rec, req)
		var out struct {
			Modules map[string]bool `json:"modules"`
		}
		if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &out) != nil {
			t.Fatalf("features: %d %s", rec.Code, rec.Body.String())
		}
		if v, ok := out.Modules["flow"]; !ok || v != on {
			t.Fatalf("flag %v: modules.flow = %v (present %v)", on, v, ok)
		}
	}
}
