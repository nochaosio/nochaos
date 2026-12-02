package api

// analyticsRoutes: what the Flink jobs compute from the stream
// (trace-analytics, log-patterns, schema-drift) and the SLOs built on it
// (analytics_*.go).
func (s *Server) analyticsRoutes(rt routes) {
	rt.authed("GET /api/servicegraph", s.serviceGraph)
	rt.authed("GET /api/servicegraph/edge", s.serviceGraphEdge)
	rt.authed("GET /api/deployments", s.deploymentsList)
	rt.authed("GET /api/deployments/{id}", s.deploymentGet)
	rt.authed("GET /api/failure-patterns", s.failurePatternsList)
	rt.authed("GET /api/failure-patterns/{id}", s.failurePatternGet)
	rt.authed("GET /api/logs/patterns", s.logPatternsList)
	rt.authed("GET /api/logs/patterns/{id}", s.logPatternGet)
	rt.authed("GET /api/slos", s.slosList)
	rt.authed("POST /api/slos", s.sloCreate)
	rt.authed("POST /api/slos/preview", s.sloPreview)
	rt.authed("GET /api/slos/{id}", s.sloGet)
	rt.authed("PUT /api/slos/{id}", s.sloUpdate)
	rt.authed("DELETE /api/slos/{id}", s.sloDelete)
	rt.authed("GET /api/schema/changes", s.schemaChanges)
	rt.authed("GET /api/schema/attributes", s.schemaAttributes)
	rt.authed("POST /api/schema/changes/{id}/ack", s.schemaAck)
}
