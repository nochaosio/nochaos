package api

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

func TestInstrumentUsesRoutePattern(t *testing.T) {
	m := metrics.New()
	s := &Server{m: m, log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/alerts/{id}", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusInternalServerError) })
	h := s.instrument(mux)
	for _, p := range []string{"/api/alerts/1", "/api/alerts/2", "/nope"} {
		h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", p, nil))
	}
	rec := httptest.NewRecorder()
	m.ServeHTTP(rec, httptest.NewRequest("GET", "/metrics", nil))
	out := rec.Body.String()
	for _, want := range []string{
		`oop_api_requests_total{route="GET /api/alerts/{id}",code="500"} 2`, // ids do not create series
		`oop_api_requests_total{route="unmatched",code="404"} 1`,
		`oop_api_request_duration_seconds_count{route="GET /api/alerts/{id}"} 2`,
	} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in:\n%s", want, out)
		}
	}
}

func TestCSRFRefusesCrossOrigin(t *testing.T) {
	ok := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	h := secureHeaders(csrf(ok))
	cases := []struct {
		name, method, path, ctype string
		hdr                       map[string]string
		want                      int
	}{
		{"same-origin portal call", "POST", "/api/alerts", "application/json", map[string]string{"Sec-Fetch-Site": "same-origin", "Origin": "https://app.example"}, 204},
		{"cross-site fetch with JSON", "POST", "/api/alerts", "application/json", map[string]string{"Sec-Fetch-Site": "cross-site", "Origin": "https://evil.example"}, 403},
		{"sibling subdomain", "DELETE", "/api/tokens/1", "application/json", map[string]string{"Sec-Fetch-Site": "same-site", "Origin": "https://docs.app.example"}, 403},
		{"old browser, foreign Origin only", "POST", "/api/alerts", "application/json", map[string]string{"Origin": "https://evil.example"}, 403},
		{"old browser, own Origin", "POST", "/api/alerts", "application/json", map[string]string{"Origin": "https://app.example"}, 204},
		{"no browser headers (curl, a webhook)", "POST", "/api/hooks/example", "application/json", nil, 204},
		{"cross-site GET is a read", "GET", "/api/alerts", "", map[string]string{"Sec-Fetch-Site": "cross-site"}, 204},
		{"heartbeat ping from anywhere", "POST", "/api/heartbeats/hb_x/ping", "", map[string]string{"Sec-Fetch-Site": "cross-site"}, 204},
		{"form post is still refused", "POST", "/api/alerts", "application/x-www-form-urlencoded", nil, 415},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := httptest.NewRequest(c.method, "https://app.example"+c.path, strings.NewReader("{}"))
			if c.ctype != "" {
				r.Header.Set("Content-Type", c.ctype)
			}
			for k, v := range c.hdr {
				r.Header.Set(k, v)
			}
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, r)
			if rec.Code != c.want {
				t.Fatalf("code %d, want %d (%s)", rec.Code, c.want, rec.Body.String())
			}
		})
	}
}

// Issue #95.8: plain HTTP from outside is moved to HTTPS, HTTPS gets HSTS,
// and nothing changes for in-cluster probes, make dev or POSTs.
func TestHTTPSOnly(t *testing.T) {
	h := httpsOnly(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) }))
	cases := []struct {
		name, method, host, path string
		hdr                      map[string]string
		code                     int
		location, hsts           string
	}{
		{"cloudflare http visitor", "GET", "nochaos.io", "/api/auth/me?x=1",
			map[string]string{"CF-Visitor": `{"scheme":"http"}`, "X-Forwarded-Proto": "https"}, 301, "https://nochaos.io/api/auth/me?x=1", ""},
		{"cloudflare https visitor", "GET", "nochaos.io", "/api/auth/me",
			map[string]string{"CF-Visitor": `{"scheme":"https"}`, "X-Forwarded-Proto": "https"}, 200, "", HSTS},
		{"proxy without cloudflare, http", "HEAD", "app.example.com", "/grafana/",
			map[string]string{"X-Forwarded-Proto": "http"}, 301, "https://app.example.com/grafana/", ""},
		{"proxy without cloudflare, https", "GET", "app.example.com", "/api/x",
			map[string]string{"X-Forwarded-Proto": "HTTPS"}, 200, "", HSTS},
		{"POST over http is not redirected", "POST", "nochaos.io", "/api/auth/login",
			map[string]string{"CF-Visitor": `{"scheme":"http"}`}, 200, "", ""},
		{"health over http is not redirected", "GET", "nochaos.io", "/healthz",
			map[string]string{"CF-Visitor": `{"scheme":"http"}`}, 200, "", ""},
		{"in-cluster probe, no headers", "GET", "10.244.1.7:8080", "/readyz", nil, 200, "", ""},
		{"in-cluster service name", "GET", "api.oop-platform.svc:8080", "/api/x",
			map[string]string{"X-Forwarded-Proto": "http"}, 200, "", ""},
		{"make dev on localhost", "GET", "localhost:18080", "/api/auth/me",
			map[string]string{"X-Forwarded-Proto": "http"}, 200, "", ""},
		{"make dev on a .localhost name", "GET", "app.localhost:18080", "/api/auth/me",
			map[string]string{"X-Forwarded-Proto": "http"}, 200, "", ""},
		{"malformed CF-Visitor falls back to XFP", "GET", "nochaos.io", "/api/x",
			map[string]string{"CF-Visitor": `nope`, "X-Forwarded-Proto": "https"}, 200, "", HSTS},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := httptest.NewRequest(c.method, "http://"+c.host+c.path, nil)
			for k, v := range c.hdr {
				r.Header.Set(k, v)
			}
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, r)
			if rec.Code != c.code || rec.Header().Get("Location") != c.location || rec.Header().Get("Strict-Transport-Security") != c.hsts {
				t.Fatalf("code %d location %q hsts %q", rec.Code, rec.Header().Get("Location"), rec.Header().Get("Strict-Transport-Security"))
			}
		})
	}
}

func TestSecureHeadersOnAPIOnly(t *testing.T) {
	h := secureHeaders(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) }))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/api/auth/me", nil))
	for k, v := range map[string]string{"X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin"} {
		if got := rec.Header().Get(k); got != v {
			t.Errorf("%s = %q, want %q", k, got, v)
		}
	}
	if !strings.Contains(rec.Header().Get("Content-Security-Policy"), "frame-ancestors 'none'") {
		t.Errorf("CSP = %q", rec.Header().Get("Content-Security-Policy"))
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/grafana/d/x", nil))
	if rec.Header().Get("X-Frame-Options") != "" {
		t.Error("embedded UIs are framed by the portal and must not get X-Frame-Options")
	}
}

// A NUL byte in the path or the query is a bad request, never a 500 from the
// database behind some handler.
func TestCleanInputRefusesNUL(t *testing.T) {
	ok := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
	for target, want := range map[string]int{
		"/api/sessions?q=abc":              http.StatusOK,
		"/api/sessions?q=%00":              http.StatusBadRequest,
		"/api/sessions?q=a%00b&x=1":        http.StatusBadRequest,
		"/api/logs/patterns?service=%2500": http.StatusOK, // a literal "%00" typed by a person
	} {
		rec := httptest.NewRecorder()
		cleanInput(ok).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, target, http.NoBody))
		if rec.Code != want {
			t.Errorf("%s: got %d, want %d", target, rec.Code, want)
		}
	}
}
