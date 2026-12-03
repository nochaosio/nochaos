package api

// accountRoutes: the signed-in account, its members and invitations,
// environments, ingestion keys, privacy, component health and the account
// lifecycle (account*.go).
func (s *Server) accountRoutes(rt routes) {
	rt.public("GET /api/invitations/{token}", s.invitationInfo)
	rt.public("POST /api/invitations/accept", s.acceptInvitation)

	rt.authed("GET /api/me", s.me)
	rt.authed("GET /api/members", s.membersList)
	rt.authed("GET /api/members/invitations", s.invitationsList)
	rt.authed("POST /api/members/invitations", s.invite)
	rt.authed("DELETE /api/members/invitations/{id}", s.revokeInvitation)
	rt.authed("PUT /api/members/{user}", s.setMemberRole)
	rt.authed("DELETE /api/members/{user}", s.removeMember)
	rt.authed("POST /api/invitations/join", s.joinWithInvitation)
	rt.authed("POST /api/account/switch", s.switchAccount)
	rt.authed("GET /api/environments", s.listEnvironments)
	rt.authed("POST /api/environments", s.createEnvironment)
	rt.authed("DELETE /api/environments/{name}", s.deleteEnvironment)
	rt.authed("GET /api/tokens", s.listTokens)
	rt.authed("POST /api/tokens", s.createToken)
	rt.authed("DELETE /api/tokens/{id}", s.revokeToken)
	rt.authed("GET /api/health", s.health)
	rt.authed("POST /api/events", s.setEvents)
	rt.authed("GET /api/privacy", s.privacyGet)
	rt.authed("PUT /api/privacy", s.privacyPut)
	rt.authed("POST /api/privacy/test", s.privacyTest)
	rt.authed("POST /api/privacy/erase", s.privacyErase)
	rt.authed("GET /api/privacy/erasures", s.privacyErasures)
	rt.authed("GET /api/data-export", s.dataExportGet)
	rt.authed("PUT /api/data-export", s.dataExportPut)
	rt.authed("DELETE /api/data-export", s.dataExportDelete)
	rt.authed("POST /api/data-export/test", s.dataExportTest)
}
