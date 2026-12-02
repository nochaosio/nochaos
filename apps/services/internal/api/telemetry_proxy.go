package api

import (
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
)

// proxyTo forwards the request to a component of the session's tenant. The
// path is kept as is (/grafana/..., /jaeger/...): both UIs are configured to
// serve from that sub path. The portal session cookie never leaves the BFF.
func (s *Server) proxyTo(w http.ResponseWriter, r *http.Request, sess Session, c backends.Component, user bool) {
	target, err := url.Parse(s.backendURL(c.Name, sess.TenantID))
	if err != nil || target.Host == "" {
		writeError(w, http.StatusBadGateway, "component unavailable")
		return
	}
	proxy := &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(target)
			pr.Out.URL.Path = r.URL.Path
			pr.Out.URL.RawPath = r.URL.RawPath
			pr.Out.Host = target.Host
			pr.Out.Header.Del("Authorization")
			pr.Out.Header.Del("X-Webauth-User")
			pr.Out.Header.Del("X-Webauth-Role")
			// The BFF's csrf middleware already refused cross-site requests
			// (CrossOriginProtection on every route, these included). Grafana
			// would check Origin again against its own Host, which is the
			// component's (grafana:3000), not the one the browser used, and
			// answer "origin not allowed" whenever the portal is reached by
			// another name (an IP, app.localhost, a dev server port).
			pr.Out.Header.Del("Origin")
			stripCookie(pr.Out, cookieName)
			if user {
				// Grafana auth.proxy trusts this header; only the BFF can reach
				// Grafana (NetworkPolicy), and the client value was removed above.
				pr.Out.Header.Set("X-Webauth-User", sess.Username)
				// Viewers (and shared read-only users) browse as Grafana Viewer: Explore, no saving.
				pr.Out.Header.Set("X-Webauth-Role", grafanaRole(sess.Role))
			}
		},
		// The embedded UIs share the portal origin: they may only be framed by
		// it, and their content types are never sniffed.
		ModifyResponse: func(resp *http.Response) error {
			resp.Header.Set("X-Content-Type-Options", "nosniff")
			if resp.Header.Get("Content-Security-Policy") == "" {
				resp.Header.Set("Content-Security-Policy", "frame-ancestors 'self'")
			}
			resp.Header.Set("X-Frame-Options", "SAMEORIGIN")
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, err error) {
			s.log.Warn("proxy", "component", c.Name, "tenant", sess.TenantID, "err", err)
			writeError(w, http.StatusBadGateway, c.Name+" is not reachable yet")
		},
	}
	proxy.ServeHTTP(w, r)
}

func stripCookie(r *http.Request, name string) {
	cookies := r.Cookies()
	r.Header.Del("Cookie")
	for _, c := range cookies {
		if c.Name != name {
			r.AddCookie(c)
		}
	}
}

func (s *Server) proxyGrafana(w http.ResponseWriter, r *http.Request, sess Session) {
	// A module the account or the member's access profile does not have is
	// closed through Grafana's datasources too (telemetry_proxy_grafana.go).
	if msg := s.grafanaDenied(r, sess); msg != "" {
		writeError(w, http.StatusForbidden, msg)
		return
	}
	s.proxyTo(w, r, sess, backends.Grafana, true)
}

func (s *Server) proxyJaeger(w http.ResponseWriter, r *http.Request, sess Session) {
	s.proxyTo(w, r, sess, backends.Jaeger, false)
}

// proxyFlow forwards /flow-lab/... to the Telemetry Flow lab (Config.FlowURL), the
// debugger behind the flow module. The lab is one shared instance, not a
// tenant component, and serves from its root: the /flow prefix is removed and
// its pages resolve their own assets and API relative to that prefix. The
// lab has no accounts, so nothing of the portal session reaches it: cookies,
// Authorization and Origin are dropped (a missing Origin is a same-origin
// call for its CSRF check). It is framed by the portal like Grafana.
func (s *Server) proxyFlow(w http.ResponseWriter, r *http.Request, sess Session) {
	if s.cfg.FlowURL == "" {
		writeError(w, http.StatusServiceUnavailable, "telemetry flow is not configured (FLOW_URL)")
		return
	}
	target, err := url.Parse(s.cfg.FlowURL)
	if err != nil || target.Host == "" {
		writeError(w, http.StatusBadGateway, "component unavailable")
		return
	}
	proxy := &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(target)
			path := strings.TrimPrefix(r.URL.Path, "/flow-lab")
			if path == "" {
				path = "/"
			}
			pr.Out.URL.Path = strings.TrimSuffix(target.Path, "/") + path
			pr.Out.URL.RawPath = ""
			pr.Out.Host = target.Host
			pr.Out.Header.Del("Authorization")
			pr.Out.Header.Del("Cookie")
			pr.Out.Header.Del("Origin")
			pr.Out.Header.Del("Referer")
		},
		ModifyResponse: func(resp *http.Response) error {
			resp.Header.Set("X-Content-Type-Options", "nosniff")
			resp.Header.Set("Content-Security-Policy", "frame-ancestors 'self'")
			resp.Header.Set("X-Frame-Options", "SAMEORIGIN")
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, err error) {
			s.log.Warn("proxy", "component", "flow", "tenant", sess.TenantID, "err", err)
			writeError(w, http.StatusBadGateway, "telemetry flow is not reachable yet")
		},
	}
	proxy.ServeHTTP(w, r)
}
