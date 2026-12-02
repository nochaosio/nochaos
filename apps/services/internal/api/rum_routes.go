package api

// rumRoutes: real user monitoring and session replay; rum-collector writes
// the index (rum*.go).
func (s *Server) rumRoutes(rt routes) {
	rt.authed("GET /api/rum/overview", s.rumOverview)
	rt.authed("GET /api/rum/vitals", s.rumVitals)
	rt.authed("GET /api/rum/pages", s.rumPages)
	rt.authed("GET /api/rum/top", s.rumTop)
	rt.authed("GET /api/rum/attributes", s.rumAttributes)
	rt.authed("GET /api/sessions", s.sessionsSearch)
	rt.authed("GET /api/sessions/{id}", s.sessionGet)
	rt.authed("GET /api/sessions/{id}/events", s.sessionEvents)
	rt.authed("GET /api/sessions/{id}/chunks/{seq}", s.sessionChunk)
	rt.authed("GET /api/sessions/{id}/share", s.shareList)
	rt.authed("POST /api/sessions/{id}/share", s.shareCreate)
	rt.authed("DELETE /api/sessions/{id}/share/{link}", s.shareRevoke)

	// Public replay links: no session, the token is the credential.
	rt.public("GET /api/public/sessions/{token}", s.publicSession)
	rt.public("GET /api/public/sessions/{token}/events", s.publicSessionEvents)
}
