package api

// llmRoutes: AI observability (llm.go). The llm module flag gates every
// route (auth_modules.go); settings and prices need admin (roles.go).
func (s *Server) llmRoutes(rt routes) {
	rt.authed("GET /api/llm/overview", s.llmOverview)
	rt.authed("GET /api/llm/timeline", s.llmTimeline)
	rt.authed("GET /api/llm/runs", s.llmRuns)
	rt.authed("GET /api/llm/settings", s.llmSettingsGet)
	rt.authed("PUT /api/llm/settings", s.llmSettingsPut)
	rt.authed("PUT /api/llm/prices", s.llmPricePut)
	rt.authed("DELETE /api/llm/prices/{model}", s.llmPriceDelete)
}
