package api

// usageRoutes: usage (and its stream and history) and the telemetry
// insights (usage.go).
func (s *Server) usageRoutes(rt routes) {
	rt.authed("GET /api/usage", s.usage)
	rt.authed("GET /api/usage/stream", s.usageStream)
	rt.authed("GET /api/usage/history", s.usageHistory)
	rt.authed("GET /api/insights", s.insights)
}
