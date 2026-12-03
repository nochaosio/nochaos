package api

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"regexp"
	"sort"
	"strings"
	"testing"

	"github.com/open-feature/go-sdk/openfeature/memprovider"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

// core marks a route that belongs to no module and always answers.
const core = features.Module("")

// routeModules is every route behind a session and the module that owns it
// (core: none). TestEveryAuthedRouteIsClassified fails when a route is added
// without an entry here, so a new screen cannot ship ungated by accident:
// map it in moduleRoutes (auth_modules.go) or list it here as core.
var routeModules = map[string]features.Module{
	// Core: the account, its people, keys, privacy and usage. (Routes of API
	// extensions belong to no module.)
	// Native dashboards mix metrics, logs and events in one board: core.
	"GET /api/dashboards": core, "POST /api/dashboards": core, "GET /api/dashboards/{id}": core,
	"PUT /api/dashboards/{id}": core, "DELETE /api/dashboards/{id}": core, "POST /api/query/oql": core,
	"PUT /api/dashboards/{id}/star": core, "DELETE /api/dashboards/{id}/star": core, "GET /api/dashboards/{id}/versions": core,
	"GET /api/dashboards/{id}/versions/{version}": core, "POST /api/dashboards/{id}/versions/{version}/restore": core,
	"GET /api/me": core, "GET /api/features": core, "GET /api/health": core,
	"GET /api/audit": core, "GET /api/audit/export": core,
	// Configuration as code checks each kind's module itself (config_routes.go).
	"GET /api/config/export": core, "GET /api/config/schema": core, "POST /api/config/plan": core, "POST /api/config/apply": core,
	"GET /api/config/keys": core, "POST /api/config/keys": core, "DELETE /api/config/keys/{id}": core,
	"GET /api/auth/mfa": core, "POST /api/auth/mfa/enrol": core, "POST /api/auth/mfa/confirm": core,
	"POST /api/auth/mfa/recovery-codes": core, "POST /api/auth/mfa/disable": core, "POST /api/auth/password": core,
	"GET /api/fake-data": core, "PUT /api/fake-data": core, "DELETE /api/fake-data": core,
	"GET /api/account/security": core, "PUT /api/account/security": core,
	"POST /api/auth/verify/resend": core,
	"POST /api/account/switch":     core, "POST /api/invitations/join": core,
	"GET /api/members": core, "GET /api/members/invitations": core, "POST /api/members/invitations": core,
	"GET /api/profiles": core, "POST /api/profiles": core, "PUT /api/profiles/{id}": core, "DELETE /api/profiles/{id}": core,
	"PUT /api/members/{user}/profile": core, "GET /api/plugins": core,
	"GET /api/internet-status":             features.Module("internet-status"),
	"DELETE /api/members/invitations/{id}": core, "PUT /api/members/{user}": core, "DELETE /api/members/{user}": core,
	"GET /api/environments": core, "POST /api/environments": core, "DELETE /api/environments/{name}": core,
	"GET /api/tokens": core, "POST /api/tokens": core, "DELETE /api/tokens/{id}": core,
	"GET /api/privacy": core, "PUT /api/privacy": core, "POST /api/privacy/test": core, "POST /api/privacy/erase": core,
	"GET /api/privacy/erasures": core, "GET /api/data-export": core, "PUT /api/data-export": core, "DELETE /api/data-export": core, "POST /api/data-export/test": core,
	"GET /api/usage": core, "GET /api/usage/history": core, "GET /api/usage/stream": core,
	"GET /api/insights": core,
	// The tenant Grafana serves metrics, logs and dashboards to several modules.
	"/grafana/": core,
	// Modules of docs/gaps.md.
	"GET /api/dashboard-tools/templates": features.Templates, "POST /api/dashboard-tools/templates/{id}/install": features.Templates,
	"GET /api/dashboard-tools/export/{id}": features.Templates, "POST /api/dashboard-tools/import": features.Templates,
	"POST /api/dashboard-tools/variable-values": features.Templates, "POST /api/funnels": features.Analytics,
	"GET /api/anomalies": features.Anomalies, "GET /api/incidents": features.Incidents, "POST /api/incidents": features.Incidents,
	"GET /api/incidents/{id}": features.Incidents, "PUT /api/incidents/{id}": features.Incidents, "DELETE /api/incidents/{id}": features.Incidents,
	"POST /api/incidents/{id}/notes": features.Incidents, "GET /api/catalog": features.Catalog, "GET /api/catalog/{service}": features.Catalog,
	"PUT /api/catalog/{service}": features.Catalog, "DELETE /api/catalog/{service}": features.Catalog, "GET /api/notebooks": features.Notebooks,
	"POST /api/notebooks": features.Notebooks, "GET /api/notebooks/{id}": features.Notebooks, "PUT /api/notebooks/{id}": features.Notebooks,
	"DELETE /api/notebooks/{id}": features.Notebooks,

	"/jaeger/": features.APM, "GET /api/traces/services": features.APM, "GET /api/traces/operations": features.APM,
	"GET /api/traces/search": features.APM, "GET /api/traces/{id}": features.APM, "GET /api/traces/{id}/logs": features.APM,
	"GET /api/traces/{id}/metrics": features.APM, "GET /api/servicemap": features.APM, "GET /api/errors": features.APM,
	"GET /api/errors/{fp}": features.APM, "GET /api/red/overview": features.APM, "GET /api/red/services": features.APM,
	"GET /api/red/services/{name}": features.APM, "GET /api/red/services/{name}/logs": features.APM,
	"GET /api/servicegraph": features.APM, "GET /api/servicegraph/edge": features.APM, "GET /api/deployments": features.Deployments,
	"GET /api/deployments/{id}": features.Deployments, "GET /api/failure-patterns": features.APM, "GET /api/failure-patterns/{id}": features.APM,

	"GET /api/infra/hosts": features.Infrastructure, "GET /api/infra/hosts/{host}": features.Infrastructure,
	"GET /api/infra/kubernetes": features.Infrastructure,

	"GET /api/logs/patterns": features.Logs, "GET /api/logs/patterns/{id}": features.Logs,
	"GET /api/query/logs": features.Logs, "GET /api/query/logs/fields": features.Logs,

	"GET /api/query/metrics": features.Metrics, "GET /api/query/metrics/labels": features.Metrics,

	// POST /api/events turns event ingestion on for the account.
	"POST /api/events": features.Events, "GET /api/events/search": features.Events, "GET /api/events/facets": features.Events,
	"GET /api/events/histogram": features.Events, "POST /api/events/sql": features.Events,

	"GET /api/alerts": features.Alerts, "POST /api/alerts": features.Alerts, "GET /api/alerts/summary": features.Alerts,
	"GET /api/alerts/history": features.Alerts, "POST /api/alerts/preview": features.Alerts, "GET /api/alerts/{id}": features.Alerts,
	"PUT /api/alerts/{id}": features.Alerts, "DELETE /api/alerts/{id}": features.Alerts, "GET /api/alerts/{id}/history": features.Alerts,
	"POST /api/alerts/{id}/mute": features.Alerts, "DELETE /api/alerts/{id}/mute": features.Alerts, "GET /api/heartbeats": features.Alerts,
	"GET /api/notification-channels": features.Alerts, "POST /api/notification-channels": features.Alerts,
	"PUT /api/notification-channels/{id}": features.Alerts, "DELETE /api/notification-channels/{id}": features.Alerts,
	"POST /api/notification-channels/{id}/test": features.Alerts,

	"GET /api/slos": features.SLO, "POST /api/slos": features.SLO, "POST /api/slos/preview": features.SLO,
	"GET /api/slos/{id}": features.SLO, "PUT /api/slos/{id}": features.SLO, "DELETE /api/slos/{id}": features.SLO,

	"GET /api/rum/overview": features.RUM, "GET /api/rum/vitals": features.RUM, "GET /api/rum/pages": features.RUM,
	"GET /api/rum/top": features.RUM, "GET /api/rum/attributes": features.RUM, "GET /api/sessions": features.RUM,
	"GET /api/sessions/{id}": features.RUM,

	"GET /api/sessions/{id}/events": features.Replay, "GET /api/sessions/{id}/chunks/{seq}": features.Replay,
	"GET /api/sessions/{id}/share": features.Replay, "POST /api/sessions/{id}/share": features.Replay,
	"DELETE /api/sessions/{id}/share/{link}": features.Replay,

	"GET /api/mcp/tokens": features.MCP, "POST /api/mcp/tokens": features.MCP, "DELETE /api/mcp/tokens/{id}": features.MCP,
	"GET /api/mcp/whoami": features.MCP, "GET /api/mcp/audit": features.MCP,

	"GET /api/schema/changes": features.Schema, "GET /api/schema/attributes": features.Schema,
	"POST /api/schema/changes/{id}/ack": features.Schema,

	"GET /api/probes": features.Synthetics, "POST /api/probes": features.Synthetics, "POST /api/probes/test": features.Synthetics,
	"GET /api/probes/{id}": features.Synthetics, "PUT /api/probes/{id}": features.Synthetics, "DELETE /api/probes/{id}": features.Synthetics,
	"POST /api/probes/{id}/enabled": features.Synthetics, "POST /api/probes/{id}/run": features.Synthetics,
	"GET /api/probes/{id}/results": features.Synthetics, "GET /api/probe-modules": features.Synthetics,
	"POST /api/probe-modules": features.Synthetics, "PUT /api/probe-modules/{id}": features.Synthetics,
	"DELETE /api/probe-modules/{id}": features.Synthetics,

	"GET /api/llm/overview": features.LLM, "GET /api/llm/timeline": features.LLM, "GET /api/llm/runs": features.LLM,
	"GET /api/llm/settings": features.LLM, "PUT /api/llm/settings": features.LLM, "PUT /api/llm/prices": features.LLM,
	"DELETE /api/llm/prices/{model}": features.LLM,

	"/flow-lab/": features.Flow,
}

// alsoNeedsWant: routes that read a second module's data and need it on too.
var alsoNeedsWant = map[string]features.Module{
	"GET /api/traces/{id}/logs":         features.Logs,
	"GET /api/traces/{id}/metrics":      features.Metrics,
	"GET /api/red/services/{name}/logs": features.Logs,
	"GET /api/anomalies":                features.APM,
	"POST /api/funnels":                 features.Events,
}

var wildcard = regexp.MustCompile(`\{[a-z]+\}`)

// samplePath turns a mux pattern into a path it matches: "GET /a/{id}" -> "/a/x1".
func samplePath(pattern string) string {
	p := pattern
	if i := strings.IndexByte(p, ' '); i >= 0 {
		p = p[i+1:]
	}
	return wildcard.ReplaceAllString(p, "x1")
}

func methodOf(pattern string) string {
	if i := strings.IndexByte(pattern, ' '); i >= 0 {
		return pattern[:i]
	}
	return http.MethodGet
}

// authedPatterns registers the API and returns every route behind a session.
func authedPatterns(t *testing.T) []string {
	t.Helper()
	s := New(Config{Edition: edition.Cloud}, nil, nil, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	var out []string
	s.routeSeen = func(pattern string, _, inner any) {
		if inner != nil {
			out = append(out, pattern)
		}
	}
	_ = s.Handler()
	sort.Strings(out)
	return out
}

func TestEveryAuthedRouteIsClassified(t *testing.T) {
	seen := map[string]bool{}
	for _, pattern := range authedPatterns(t) {
		seen[pattern] = true
		want, ok := routeModules[pattern]
		if !ok {
			t.Errorf("%s is not classified: map it to a module in moduleRoutes (auth_modules.go) or list it as core in routeModules", pattern)
			continue
		}
		got, gated := moduleFor(samplePath(pattern))
		if !gated {
			got = core
		}
		if got != want {
			t.Errorf("%s: gated by %q, routeModules says %q", pattern, got, want)
		}
		mods := modulesFor(samplePath(pattern))
		if extra, ok := alsoNeedsWant[pattern]; ok {
			if len(mods) != 2 || mods[1] != extra {
				t.Errorf("%s: needs %v, want %q as well", pattern, mods, extra)
			}
		} else if len(mods) > 1 {
			t.Errorf("%s: needs %v, only its owner expected", pattern, mods)
		}
	}
	for pattern := range routeModules {
		if !seen[pattern] {
			t.Errorf("routeModules lists %s, which is not a route any more", pattern)
		}
	}
	// Every module but replay's playback (inside the rum session page) owns routes.
	owned := map[features.Module]bool{}
	for _, m := range routeModules {
		owned[m] = true
	}
	for _, m := range features.All {
		if !owned[m] {
			t.Errorf("module %s owns no API route", m)
		}
	}
}

// onlyOn is a flag set with exactly the given modules on.
func onlyOn(on ...features.Module) features.Set {
	set := features.Set{}
	for _, m := range features.All {
		set[m] = false
	}
	for _, m := range on {
		set[m] = true
	}
	return set
}

// With exactly one module on, its own routes answer (unless they also read a
// module that is off), every other module's routes do not and core always does.
func TestModuleMatrixOneOn(t *testing.T) {
	routes := authedPatterns(t)
	for _, m := range features.All {
		set := onlyOn(m)
		for _, pattern := range routes {
			owner := routeModules[pattern]
			_, off := moduleOff(samplePath(pattern), set)
			_, needsOther := alsoNeedsWant[pattern]
			want := owner != core && (owner != m || needsOther)
			if off != want {
				t.Errorf("only %s on: %s off=%v, want %v", m, pattern, off, want)
			}
		}
	}
}

// With exactly one module off, only its routes (and the ones that also read
// it) stop answering.
func TestModuleMatrixOneOff(t *testing.T) {
	routes := authedPatterns(t)
	for _, m := range features.All {
		set := features.AllOn()
		set[m] = false
		for _, pattern := range routes {
			_, off := moduleOff(samplePath(pattern), set)
			want := routeModules[pattern] == m || alsoNeedsWant[pattern] == m
			if off != want {
				t.Errorf("only %s off: %s off=%v, want %v", m, pattern, off, want)
			}
		}
	}
}

// End to end through the handler: with a module's flag off, each of its
// routes answers 404 "turned off" for every method, before any role check.
func TestEveryModuleRouteAnswers404WhenOff(t *testing.T) {
	routes := authedPatterns(t)
	for _, m := range features.All {
		t.Run(string(m), func(t *testing.T) {
			s, c := gatedServer(t, map[string]memprovider.InMemoryFlag{m.Key(): off()})
			h := s.Handler()
			n := 0
			for _, pattern := range routes {
				if routeModules[pattern] != m && alsoNeedsWant[pattern] != m {
					continue
				}
				n++
				var body io.Reader
				if methodOf(pattern) != http.MethodGet {
					body = strings.NewReader("{}")
				}
				req := httptest.NewRequest(methodOf(pattern), samplePath(pattern), body)
				req.Header.Set("Content-Type", "application/json")
				req.AddCookie(c)
				rec := httptest.NewRecorder()
				h.ServeHTTP(rec, req)
				if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), "turned off") {
					t.Errorf("%s with %s off: %d %s", pattern, m, rec.Code, strings.TrimSpace(rec.Body.String()))
				}
			}
			if n == 0 {
				t.Fatalf("no route checked for %s", m)
			}
		})
	}
}

// A viewer gets the same 404 as an owner on a write to an off
// module: a 403 would reveal the route.
func TestOffModuleHidesBeforeRoleCheck(t *testing.T) {
	s, c := gatedServer(t, map[string]memprovider.InMemoryFlag{features.SLO.Key(): off()})
	s.roles = newRoleCache(func(context.Context, string, string) (string, error) { return store.RoleViewer, nil })
	req := httptest.NewRequest(http.MethodPost, "/api/slos", strings.NewReader("{}"))
	req.Header.Set("Content-Type", "application/json")
	req.AddCookie(c)
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("viewer POST /api/slos with slo off: %d %s", rec.Code, rec.Body)
	}
}
