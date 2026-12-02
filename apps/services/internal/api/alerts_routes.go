package api

// alertsRoutes: alert rules, their history and heartbeats (alerts*.go).
func (s *Server) alertsRoutes(rt routes) {
	// Pings come from jobs: the token in the URL is the whole credential
	// (GET eases curl in cron).
	rt.public("POST /api/heartbeats/{token}/ping", s.heartbeatPing)
	rt.public("GET /api/heartbeats/{token}/ping", s.heartbeatPing)

	rt.authed("GET /api/alerts", s.alertsList)
	rt.authed("GET /api/heartbeats", s.heartbeatsList)
	rt.authed("POST /api/alerts", s.alertCreate)
	rt.authed("GET /api/alerts/summary", s.alertSummary)
	rt.authed("GET /api/alerts/history", s.alertHistory)
	rt.authed("POST /api/alerts/preview", s.alertPreview)
	rt.authed("GET /api/alerts/{id}", s.alertGet)
	rt.authed("PUT /api/alerts/{id}", s.alertUpdate)
	rt.authed("DELETE /api/alerts/{id}", s.alertDelete)
	rt.authed("GET /api/alerts/{id}/history", s.alertHistory)
	rt.authed("POST /api/alerts/{id}/mute", s.alertMute)
	rt.authed("DELETE /api/alerts/{id}/mute", s.alertUnmute)
}
