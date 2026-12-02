package api

// mcpRoutes: MCP server keys (mcp.go). What the MCP server then calls are
// ordinary routes an MCP key may read (mcpReadPrefixes).
func (s *Server) mcpRoutes(rt routes) {
	rt.authed("GET /api/mcp/tokens", s.mcpTokensList)
	rt.authed("POST /api/mcp/tokens", s.mcpTokenCreate)
	rt.authed("DELETE /api/mcp/tokens/{id}", s.mcpTokenRevoke)
	rt.authed("GET /api/mcp/whoami", s.mcpWhoami)
	rt.authed("GET /api/mcp/audit", s.mcpAuditList)
}
