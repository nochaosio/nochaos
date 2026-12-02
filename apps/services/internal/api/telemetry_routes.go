package api

// telemetryRoutes: queries over the tenant's own stores (events, traces,
// errors, infrastructure, RED, raw metrics and logs) and the embedded
// Grafana and Jaeger UIs (telemetry_*.go).
func (s *Server) telemetryRoutes(rt routes) {
	rt.heavy("GET /api/events/search", s.eventsSearch)
	rt.heavy("GET /api/events/facets", s.eventsFacets)
	rt.heavy("GET /api/events/histogram", s.eventsHistogram)
	rt.heavy("POST /api/events/sql", s.eventsSQL)
	rt.authed("GET /api/traces/services", s.traceServices)
	rt.authed("GET /api/traces/operations", s.traceOperations)
	rt.heavy("GET /api/traces/search", s.traceSearch)
	rt.authed("GET /api/traces/{id}", s.traceGet)
	// Correlation between signals (telemetry_correlate.go).
	rt.authed("GET /api/traces/{id}/logs", s.traceLogs)
	rt.authed("GET /api/traces/{id}/metrics", s.traceMetrics)
	rt.authed("GET /api/servicemap", s.serviceMap)
	rt.authed("GET /api/errors", s.errorsList)
	rt.authed("GET /api/errors/{fp}", s.errorGet)
	rt.authed("GET /api/infra/hosts", s.infraHosts)
	rt.authed("GET /api/infra/hosts/{host}", s.infraHost)
	rt.authed("GET /api/infra/kubernetes", s.infraKubernetes)
	// Raw store queries, also what the MCP server offers AI clients.
	rt.heavy("GET /api/query/metrics", s.queryMetrics)
	rt.authed("GET /api/query/metrics/labels", s.queryMetricLabels)
	rt.heavy("GET /api/query/logs", s.queryLogs)
	rt.authed("GET /api/query/logs/fields", s.queryLogFields)
	rt.authed("GET /api/red/overview", s.redOverview)
	rt.authed("GET /api/red/services", s.redServices)
	rt.authed("GET /api/red/services/{name}", s.redService)
	rt.heavy("GET /api/red/services/{name}/logs", s.serviceLogs)

	// Embedded UIs. The tenant comes from the session, never from the path.
	rt.authed("/grafana/", s.proxyGrafana)
	rt.authed("/jaeger/", s.proxyJaeger)
	rt.authed("/flow-lab/", s.proxyFlow)
}
