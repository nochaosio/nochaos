package api

import (
	"encoding/json"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

// csrf rejects cross-site state changes in two layers:
//   - every mutating /api call must be JSON (a cross-site form cannot send
//     that without a CORS preflight);
//   - a browser request whose Sec-Fetch-Site or Origin says it comes from
//     another site is refused for every unsafe method (net/http's
//     CrossOriginProtection), so the session cookie no longer relies on
//     SameSite=Lax alone. Requests without those headers (curl, SDKs,
//     webhooks, heartbeat crons) are not browsers and pass.
func csrf(next http.Handler) http.Handler {
	cop := http.NewCrossOriginProtection()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Heartbeat pings authenticate with a Bearer key, never a cookie, so
		// they are no CSRF target and crons can POST them without a body.
		if strings.HasPrefix(r.URL.Path, "/api/heartbeats/") {
			next.ServeHTTP(w, r)
			return
		}
		if err := cop.Check(r); err != nil {
			writeError(w, http.StatusForbidden, "cross-origin request refused")
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") && r.Method != http.MethodGet && r.Method != http.MethodHead {
			if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
				writeError(w, http.StatusUnsupportedMediaType, "content-type must be application/json")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// secureHeaders adds the browser hardening headers to every /api response
// (the portal's nginx sets them for the SPA, but API responses reach the
// browser directly). The embedded UIs under /grafana/, /jaeger/ and /flow-lab/
// keep their own headers: they are framed by the portal.
func secureHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			h := w.Header()
			h.Set("X-Content-Type-Options", "nosniff")
			h.Set("X-Frame-Options", "DENY")
			h.Set("Referrer-Policy", "same-origin")
			h.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
		}
		next.ServeHTTP(w, r)
	})
}

// HSTS is sent on responses the visitor got over HTTPS. includeSubDomains:
// every public host of the domain is behind Cloudflare with a certificate.
const HSTS = "max-age=31536000; includeSubDomains"

// externalScheme is the scheme the visitor used before the edge: TLS ends
// at Cloudflare, which says so in CF-Visitor ({"scheme":"http"}), and
// Envoy talks TLS to the tunnel, so its X-Forwarded-Proto says https even
// for a plain-HTTP visitor. CF-Visitor wins; X-Forwarded-Proto (first hop)
// covers a deploy without Cloudflare. "" when neither says: in-cluster
// callers (probes, other services) talk to the pod directly.
func externalScheme(r *http.Request) string {
	if v := r.Header.Get("CF-Visitor"); v != "" {
		var cf struct {
			Scheme string `json:"scheme"`
		}
		if json.Unmarshal([]byte(v), &cf) == nil && (cf.Scheme == "http" || cf.Scheme == "https") {
			return cf.Scheme
		}
	}
	p, _, _ := strings.Cut(r.Header.Get("X-Forwarded-Proto"), ",")
	switch p = strings.ToLower(strings.TrimSpace(p)); p {
	case "http", "https":
		return p
	}
	return ""
}

// localHost reports a host that is never public: make dev
// (http://localhost:18080, *.localhost), loopback addresses and
// in-cluster names (bare service names, *.svc, *.svc.cluster.local).
func localHost(host string) bool {
	h := strings.ToLower(host)
	if hh, _, err := net.SplitHostPort(h); err == nil {
		h = hh
	}
	h = strings.Trim(h, "[]")
	if ip := net.ParseIP(h); ip != nil {
		return ip.IsLoopback() || ip.IsPrivate()
	}
	return h == "localhost" || !strings.Contains(h, ".") ||
		strings.HasSuffix(h, ".localhost") ||
		strings.HasSuffix(h, ".local") || strings.HasSuffix(h, ".svc") || strings.HasSuffix(h, ".svc.cluster.local")
}

// httpsOnly sends HSTS to visitors on HTTPS and moves page loads made over
// plain HTTP to HTTPS (issue #95.8). Only GET and HEAD are redirected: a
// POST would be replayed as GET by older clients and its body is already
// sent anyway. Local and in-cluster hosts and the health and metrics
// endpoints are never redirected.
func httpsOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch externalScheme(r) {
		case "https":
			w.Header().Set("Strict-Transport-Security", HSTS)
		case "http":
			probe := r.URL.Path == "/healthz" || r.URL.Path == "/readyz" || r.URL.Path == "/metrics"
			if (r.Method == http.MethodGet || r.Method == http.MethodHead) && !probe && !localHost(r.Host) {
				http.Redirect(w, r, "https://"+r.Host+r.URL.RequestURI(), http.StatusMovedPermanently) //nolint:gosec // same host the edge routed the request to, only the scheme changes
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

type statusRecorder struct {
	http.ResponseWriter
	code int
}

func (r *statusRecorder) WriteHeader(code int) { r.code = code; r.ResponseWriter.WriteHeader(code) }

// Flush keeps SSE working through the recorder.
func (r *statusRecorder) Flush() {
	if f, ok := r.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

// Unwrap lets http.ResponseController and the reverse proxy reach the
// underlying writer (needed for websocket upgrades).
func (r *statusRecorder) Unwrap() http.ResponseWriter { return r.ResponseWriter }

func (s *Server) instrument(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, code: http.StatusOK}
		next.ServeHTTP(rec, r)
		// The mux pattern ("GET /api/alerts/{id}") keeps the label bounded.
		route := r.Pattern
		if route == "" {
			route = "unmatched"
		}
		s.m.Inc("oop_api_requests_total", "route", route, "code", metrics.Code(rec.code))
		if !strings.HasSuffix(r.URL.Path, "/stream") {
			s.m.Observe("oop_api_request_duration_seconds", time.Since(start).Seconds(), "route", route)
		}
		if strings.HasPrefix(r.URL.Path, "/api/") && !strings.HasSuffix(r.URL.Path, "/stream") {
			s.log.Debug("request", "method", r.Method, "path", r.URL.Path, "code", rec.code, "dur", time.Since(start))
		}
	})
}

// cleanInput refuses a request whose path or query carries a NUL byte. No
// screen sends one; PostgreSQL rejects it in a text value, which used to
// surface as a 500 from whichever handler passed the filter on.
func cleanInput(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.ContainsRune(r.URL.Path, 0) || strings.Contains(r.URL.RawQuery, "%00") {
			writeError(w, http.StatusBadRequest, "the request has an invalid character (NUL)")
			return
		}
		next.ServeHTTP(w, r)
	})
}
