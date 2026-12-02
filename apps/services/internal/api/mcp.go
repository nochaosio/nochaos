package api

import (
	"cmp"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/internal/tokens"
)

// MCP keys (docs/mcp.md): an AI client talks to the MCP server (cmd/mcp),
// which calls this API with the client's "Bearer mcp_..." key. The key acts
// as the member who created it, always with the viewer role, and only on the
// read routes below. The whole path is behind the mcp module flag, which is
// off unless a flag rule turns it on.

// mcpReadPrefixes are the routes an MCP key may GET. Everything else (members,
// API keys, privacy, replay recordings, heartbeat ping tokens, the
// embedded Grafana and Jaeger) stays with the portal session.
var mcpReadPrefixes = []string{
	"/api/mcp/whoami", "/api/environments", "/api/usage", "/api/insights", "/api/health",
	"/api/red/", "/api/traces/", "/api/servicemap", "/api/servicegraph", "/api/errors",
	"/api/deployments", "/api/failure-patterns", "/api/logs/patterns", "/api/slos",
	"/api/schema/", "/api/alerts", "/api/infra/", "/api/events/search", "/api/events/facets",
	"/api/events/histogram", "/api/rum/", "/api/sessions", "/api/query/",
	"/api/llm/overview", "/api/llm/runs", "/api/llm/timeline",
}

// mcpReadPosts are POSTs that change nothing (read-only ClickHouse user).
var mcpReadPosts = map[string]bool{"/api/events/sql": true}

// mcpAllowed reports whether an MCP key may make this call.
func mcpAllowed(method, path string) bool {
	if method == http.MethodPost {
		return mcpReadPosts[path]
	}
	if method != http.MethodGet && method != http.MethodHead {
		return false
	}
	if replayRoute(path) || path == "/api/usage/stream" {
		return false // recordings carry what users typed; SSE never ends
	}
	for _, p := range mcpReadPrefixes {
		if path == p || (strings.HasSuffix(p, "/") && strings.HasPrefix(path, p)) || strings.HasPrefix(path, p+"/") {
			return true
		}
	}
	return false
}

// mcpSession authenticates "Authorization: Bearer mcp_...". The role and the
// module are checked by requireSession like any other session. Revoked and
// expired keys are not found.
func (s *Server) mcpSession(r *http.Request) (Session, bool) {
	plain, ok := tokens.MCPFromAuthorization(r.Header.Get("Authorization"))
	if !ok || s.mcpLookup == nil {
		return Session{}, false
	}
	t, err := s.mcpLookup(r.Context(), tokens.Hash(plain))
	if err != nil {
		if !errors.Is(err, store.ErrNotFound) {
			s.log.Warn("mcp token lookup", "err", err)
		}
		return Session{}, false
	}
	return Session{UserID: t.UserID, TenantID: t.TenantID, Username: t.CreatedBy, MCP: true, MCPTokenID: t.ID, MCPEnv: t.Environment}, true
}

// checkMCP applies what only MCP keys get: read routes, viewer role, the
// environment scope, the module flag and a rate limit per key. It writes the
// error and returns false.
func (s *Server) checkMCP(w http.ResponseWriter, r *http.Request, sess *Session) bool {
	sess.Role = store.RoleViewer
	sess.ReadOnly = false
	if !mcpAllowed(r.Method, r.URL.Path) {
		s.refuseMCP(w, r, *sess, http.StatusForbidden, "MCP keys are read-only and cannot call this route")
		return false
	}
	if sess.MCPEnv != "" {
		if !mcpEnvAllowed(r.URL.Path) {
			s.refuseMCP(w, r, *sess, http.StatusForbidden, fmt.Sprintf("this MCP key reads only the environment %q, and this route reads every environment", sess.MCPEnv))
			return false
		}
		if err := scopeToEnv(r, sess.MCPEnv); err != nil {
			s.refuseMCP(w, r, *sess, http.StatusForbidden, err.Error())
			return false
		}
	}
	if !s.modules(r.Context(), *sess).On(features.MCP) {
		s.refuseMCP(w, r, *sess, http.StatusNotFound, "the MCP module is turned off for this account")
		return false
	}
	if !s.allow(r.Context(), "mcp", sess.MCPTokenID, mcpCallsPerMinute, time.Minute) {
		w.Header().Set("Retry-After", "60")
		writeError(w, http.StatusTooManyRequests, fmt.Sprintf("this MCP key made more than %d calls in a minute; wait and try again", mcpCallsPerMinute))
		return false
	}
	return true
}

// refuseMCP answers a refused MCP call and audits it, so the owner sees what
// a key tried and could not do. Rate-limited calls are not audited (a client
// in a loop would flood the table); they are counted in the logs.
func (s *Server) refuseMCP(w http.ResponseWriter, r *http.Request, sess Session, code int, msg string) {
	writeError(w, code, msg)
	s.auditMCP(sess, store.MCPCall{TokenID: sess.MCPTokenID, Tool: mcpTool(r.Header.Get("X-MCP-Tool")), Method: r.Method, Route: r.URL.Path, Status: code})
}

const mcpCallsPerMinute = 240

// MCP keys, for the portal and admins.

func (s *Server) mcpTokensList(w http.ResponseWriter, r *http.Request, sess Session) {
	list, err := s.store.MCPTokens(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

// mcpExpiryDays are the lifetimes a new key can have.
var mcpExpiryDays = map[int]bool{7: true, 30: true, 90: true}

func (s *Server) mcpTokenCreate(w http.ResponseWriter, r *http.Request, sess Session) {
	// A shared read-only account shows the flow but never issues a key.
	if sess.ReadOnly {
		writeError(w, http.StatusForbidden, "this account is shared and read-only")
		return
	}
	var req struct {
		Name          string `json:"name"`
		Environment   string `json:"environment"`
		ExpiresInDays *int   `json:"expires_in_days"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if n := utf8.RuneCountInString(req.Name); n < 1 || n > 64 || strings.ContainsAny(req.Name, "<>\n\r") {
		writeError(w, http.StatusBadRequest, "name must be 1-64 characters, such as \"claude-code laptop\"")
		return
	}
	days := 30
	if req.ExpiresInDays != nil {
		days = *req.ExpiresInDays
	}
	if !mcpExpiryDays[days] {
		writeError(w, http.StatusBadRequest, "expires_in_days must be 7, 30 or 90")
		return
	}
	spec := store.MCPTokenSpec{Name: req.Name, Environment: strings.TrimSpace(req.Environment), TTL: time.Duration(days) * 24 * time.Hour}
	ctx := s.auditCtx(r, sess, "mcp_key.create", auditTarget{Type: "mcp_key", Label: req.Name},
		map[string]any{"environment": spec.Environment, "expires_in_days": days})
	tok, plain, err := s.store.CreateMCPToken(ctx, sess.TenantID, sess.UserID, spec)
	switch {
	case errors.Is(err, store.ErrMCPTokenLimit):
		writeError(w, http.StatusConflict, err.Error())
		return
	case errors.Is(err, store.ErrUnknownEnvironment):
		writeError(w, http.StatusBadRequest, "environment must be one of the account's environments, or empty for all of them")
		return
	case errors.Is(err, store.ErrTenantInactive):
		writeError(w, http.StatusForbidden, err.Error())
		return
	case err != nil:
		s.internalError(w, err)
		return
	}
	s.auditFlush(ctx)
	writeJSON(w, http.StatusCreated, map[string]any{"token": tok, "plain": plain, "url": s.mcpURL()})
}

// mcpAuditList answers GET /api/mcp/audit?limit=: the account's recent MCP
// calls (admins; never the queries or the answers).
func (s *Server) mcpAuditList(w http.ResponseWriter, r *http.Request, sess Session) {
	limit := 100
	if n, err := strconv.Atoi(r.URL.Query().Get("limit")); err == nil && n > 0 {
		limit = min(n, 500)
	}
	list, err := s.store.MCPAudit(r.Context(), sess.TenantID, limit)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) mcpTokenRevoke(w http.ResponseWriter, r *http.Request, sess Session) {
	err := s.store.RevokeMCPToken(r.Context(), sess.TenantID, r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "key not found or already revoked")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	s.audit(r, sess, "mcp_key.revoke", auditTarget{Type: "mcp_key", ID: r.PathValue("id")}, nil)
	w.WriteHeader(http.StatusNoContent)
}

// mcpURL is the address AI clients connect to (portal host, /mcp).
func (s *Server) mcpURL() string { return strings.TrimRight(s.cfg.PublicURL, "/") + "/mcp" }

// mcpWhoami tells the MCP server (and the model) which account a key reads:
// name, plan, environments and the modules that are on.
func (s *Server) mcpWhoami(w http.ResponseWriter, r *http.Request, sess Session) {
	ctx := r.Context()
	t, err := s.store.Tenant(ctx, sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	envs, err := s.store.Environments(ctx, sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	names := make([]string, 0, len(envs))
	for _, e := range envs {
		if sess.MCPEnv == "" || e.Name == sess.MCPEnv {
			names = append(names, e.Name)
		}
	}
	scope := map[string]any{"environment": nil, "read_only": true}
	if sess.MCPEnv != "" {
		scope["environment"] = sess.MCPEnv
	}
	q := s.quota(ctx, t)
	retention := map[string]int{}
	for sig, d := range q.RetentionDays {
		retention[string(sig)] = d
	}
	// "plan" names what an edition sells, when it sells one; the community
	// edition has none and leaves the name empty.
	writeJSON(w, http.StatusOK, map[string]any{
		"account":        map[string]any{"id": t.ID, "name": cmp.Or(t.OrgName, sess.Username), "kind": t.Kind, "status": t.Status},
		"plan":           map[string]any{"id": q.Plan, "name": q.PlanName, "retention_days": retention},
		"user":           sess.Username,
		"role":           sess.Role,
		"environments":   names,
		"modules":        moduleState(s.modules(ctx, sess)),
		"ranges":         []string{"15m", "1h", "6h", "24h", "3d", "7d", "15d", "30d"},
		"server_time":    time.Now().UTC().Format(time.RFC3339),
		"environment_by": map[string]string{"metrics": lEnv, "logs": "deployment.environment.name", "traces": "deployment.environment.name"},
		"scope":          scope,
	})
}

// Raw queries: MetricsQL and LogsQL on the tenant's own stores.

const (
	queryMaxSeries = 100
	queryMaxPoints = 300
	logsMaxRows    = 500
	logsMaxBytes   = 4 << 20
)
