package api

import (
	"context"
	"net/http"
	"strings"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// moduleRoutes maps API paths to the optional module that owns them. Paths
// not listed here are core and always answer. Metrics has no API of its own
// for the portal (it lives in the tenant Grafana, shared with dashboards):
// only the raw queries the native explorer and the MCP server use are gated
// here. TestEveryAuthedRouteIsClassified keeps this list and the route table
// in step: a new route is either mapped here or listed as core there.
var moduleRoutes = []struct {
	prefix string
	exact  bool
	module features.Module
}{
	{"/api/red/", false, features.APM},
	{"/api/traces/", false, features.APM},
	{"/api/servicemap", true, features.APM},
	{"/api/errors", true, features.APM},
	{"/api/errors/", false, features.APM},
	{"/api/servicegraph", true, features.APM},
	{"/api/servicegraph/", false, features.APM},
	{"/api/deployments", true, features.Deployments},
	{"/api/deployments/", false, features.Deployments},
	{"/api/failure-patterns", true, features.APM},
	{"/api/failure-patterns/", false, features.APM},
	{"/api/logs/patterns", true, features.Logs},
	{"/api/logs/patterns/", false, features.Logs},
	{"/api/slos", true, features.SLO},
	{"/api/slos/", false, features.SLO},
	{"/jaeger/", false, features.APM},
	{"/api/infra/", false, features.Infrastructure},
	{"/api/events", true, features.Events},
	{"/api/events/", false, features.Events},
	{"/api/alerts", true, features.Alerts},
	{"/api/alerts/", false, features.Alerts},
	// Heartbeats are alert rules of kind heartbeat. Only the list is gated:
	// the ping (/api/heartbeats/{token}/ping) is public and answers 404 by
	// itself for a rule that is gone.
	{"/api/heartbeats", true, features.Alerts},
	// Channels only ever carry alert notifications (the portal's
	// /notifications page belongs to the alerts module too).
	{"/api/notification-channels", true, features.Alerts},
	{"/api/notification-channels/", false, features.Alerts},
	{"/api/rum/", false, features.RUM},
	{"/api/sessions", true, features.RUM},
	{"/api/sessions/", false, features.RUM},
	{"/api/mcp/", false, features.MCP},
	{"/api/query/metrics", false, features.Metrics},
	{"/api/query/logs", false, features.Logs},
	{"/api/schema/", false, features.Schema},
	{"/api/probes", true, features.Synthetics},
	{"/api/probes/", false, features.Synthetics},
	{"/api/probe-modules", true, features.Synthetics},
	{"/api/probe-modules/", false, features.Synthetics},
	{"/api/llm/", false, features.LLM},
	{"/flow-lab/", false, features.Flow},
	// Modules of docs/gaps.md (2026-11-20).
	{"/api/dashboard-tools/", false, features.Templates},
	{"/api/funnels", true, features.Analytics},
	{"/api/anomalies", true, features.Anomalies},
	{"/api/incidents", true, features.Incidents},
	{"/api/incidents/", false, features.Incidents},
	{"/api/catalog", true, features.Catalog},
	{"/api/catalog/", false, features.Catalog},
	{"/api/notebooks", true, features.Notebooks},
	{"/api/notebooks/", false, features.Notebooks},
}

// replayRoutes are the parts of a session only the replay module serves:
// the recording itself and the public links to it. The list and the
// signals stay with the rum module.
func replayRoute(path string) bool {
	if !strings.HasPrefix(path, "/api/sessions/") {
		return false
	}
	return strings.HasSuffix(path, "/events") || strings.Contains(path, "/chunks/") || strings.Contains(path, "/share")
}

// alsoNeeds lists routes of one module that read another module's data:
// they answer only while both are on. The trace's logs and metrics (APM
// correlation) and a service's log lines read the log and metric stores.
var alsoNeeds = []struct {
	prefix, suffix string
	module         features.Module
}{
	{"/api/traces/", "/logs", features.Logs},
	{"/api/traces/", "/metrics", features.Metrics},
	{"/api/red/services/", "/logs", features.Logs},
	// Anomalies read the APM spanmetrics; a funnel reads events.
	{"/api/anomalies", "", features.APM},
	{"/api/funnels", "", features.Events},
}

// modulesFor returns every module path needs: its owner first, then the
// modules whose data it also reads. Core paths need none.
func modulesFor(path string) []features.Module {
	m, ok := moduleFor(path)
	if !ok {
		return nil
	}
	out := []features.Module{m}
	for _, a := range alsoNeeds {
		exact := a.suffix == "" && path == a.prefix // a whole route of the module, e.g. /api/anomalies
		if exact || (a.suffix != "" && strings.HasPrefix(path, a.prefix) && strings.HasSuffix(path, a.suffix) && len(path) > len(a.prefix)+len(a.suffix)) {
			out = append(out, a.module)
		}
	}
	return out
}

// moduleOff returns the first module path needs that is off for the set.
func moduleOff(path string, set features.Set) (features.Module, bool) {
	for _, m := range modulesFor(path) {
		if !set.On(m) {
			return m, true
		}
	}
	return "", false
}

// moduleFor returns the module that owns path, if any.
func moduleFor(path string) (features.Module, bool) {
	if replayRoute(path) {
		return features.Replay, true
	}
	for _, r := range moduleRoutes {
		if (r.exact && path == r.prefix) || (!r.exact && strings.HasPrefix(path, r.prefix)) {
			return r.module, true
		}
	}
	// A plugin's routes belong to its module (plugins.go).
	return pluginModule(path)
}

// modules evaluates the module flags for the session's account. The plan is
// loaded only when the per-tenant flag cache misses.
func (s *Server) modules(ctx context.Context, sess Session) features.Set {
	set := s.cfg.Features.Modules(ctx, sess.TenantID, func(ctx context.Context) (features.Subject, error) {
		return s.subject(ctx, sess)
	})
	// A module the member's access profile closes (none) is off for them:
	// the portal hides it like a module the account does not have.
	if _, perms, ok := s.profileOf(ctx, sess); ok {
		narrowed := features.Set{}
		for k, v := range set {
			narrowed[k] = v && perms[string(k)] != "none"
		}
		set = narrowed
	}
	// The account class records no browser sessions (signals.AccountClass).
	if signals.InClass(sess.TenantID) {
		copy := features.Set{}
		for k, v := range set {
			copy[k] = v
		}
		copy[features.RUM] = false
		copy[features.Replay] = false
		return copy
	}
	return set
}

// storeSubject loads what flag rules can target: plan, account kind, a
// shared read-only session and the modules an operator opted the account into.
func (s *Server) storeSubject(ctx context.Context, sess Session) (features.Subject, error) {
	t, err := s.store.Tenant(ctx, sess.TenantID)
	if err != nil {
		return features.Subject{}, err
	}
	optin, err := s.store.ModuleOptIn(ctx, sess.TenantID)
	if err != nil {
		return features.Subject{}, err
	}
	return features.Subject{Plan: t.PlanID, Kind: t.Kind, ReadOnly: sess.ReadOnly, OptIn: optin}, nil
}

// moduleState is the JSON shape the portal reads ({"apm": true, ...}).
func moduleState(set features.Set) map[string]bool {
	out := make(map[string]bool, len(features.All))
	for _, m := range features.All {
		out[string(m)] = set.On(m)
	}
	return out
}

// features answers GET /api/features: the modules on for this account.
func (s *Server) featuresGet(w http.ResponseWriter, r *http.Request, sess Session) {
	writeJSON(w, http.StatusOK, map[string]any{"modules": moduleState(s.modules(r.Context(), sess))})
}
