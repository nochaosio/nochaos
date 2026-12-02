package api

// probesRoutes: synthetic probes and their modules (probes.go). The
// synthetics module flag gates every route (auth_modules.go).
func (s *Server) probesRoutes(rt routes) {
	rt.authed("GET /api/probes", s.probesList)
	rt.authed("POST /api/probes", s.probeCreate)
	rt.authed("POST /api/probes/test", s.probeTest)
	rt.authed("GET /api/probes/{id}", s.probeGet)
	rt.authed("PUT /api/probes/{id}", s.probeUpdate)
	rt.authed("DELETE /api/probes/{id}", s.probeDelete)
	rt.authed("POST /api/probes/{id}/enabled", s.probePause)
	rt.authed("POST /api/probes/{id}/run", s.probeRunNow)
	rt.authed("GET /api/probes/{id}/results", s.probeResults)
	rt.authed("GET /api/probe-modules", s.probeModulesList)
	rt.authed("POST /api/probe-modules", s.probeModuleCreate)
	rt.authed("PUT /api/probe-modules/{id}", s.probeModuleUpdate)
	rt.authed("DELETE /api/probe-modules/{id}", s.probeModuleDelete)
}
