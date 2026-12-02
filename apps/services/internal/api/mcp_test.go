package api

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/mcp"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

func TestMCPAllowed(t *testing.T) {
	for _, c := range []struct {
		method, path string
		want         bool
	}{
		{"GET", "/api/red/services", true},
		{"GET", "/api/red/services/checkout", true},
		{"GET", "/api/traces/abc", true},
		{"GET", "/api/errors", true},
		{"GET", "/api/errors/fp1", true},
		{"GET", "/api/usage", true},
		{"GET", "/api/usage/history", true},
		{"GET", "/api/query/logs", true},
		{"GET", "/api/mcp/whoami", true},
		{"GET", "/api/sessions", true},
		{"GET", "/api/sessions/s1", true},
		{"POST", "/api/events/sql", true},
		// Never with an MCP key.
		{"GET", "/api/usage/stream", false},
		{"GET", "/api/sessions/s1/events", false},
		{"GET", "/api/sessions/s1/chunks/0", false},
		{"GET", "/api/sessions/s1/share", false},
		{"GET", "/api/mcp/tokens", false},
		{"POST", "/api/mcp/tokens", false},
		{"GET", "/api/tokens", false},
		{"GET", "/api/members", false},
		{"GET", "/api/me", false},
		{"GET", "/api/heartbeats", false},
		{"GET", "/api/privacy", false},
		{"GET", "/api/audit", false},
		{"GET", "/grafana/api/datasources", false},
		{"GET", "/jaeger/api/traces", false},
		{"POST", "/api/alerts", false},
		{"PUT", "/api/alerts/a1", false},
		{"DELETE", "/api/slos/s1", false},
		{"POST", "/api/slos/preview", false},
		{"GET", "/api/errorsx", false},
		{"GET", "/api/usagex", false},
	} {
		if got := mcpAllowed(c.method, c.path); got != c.want {
			t.Errorf("%s %s: allowed=%v, want %v", c.method, c.path, got, c.want)
		}
	}
}

// Every MCP tool calls a route that exists, that an MCP key may call, and
// that belongs to the module the tool is listed under (tools/list hides the
// tools of modules that are off).
func TestToolsOnlyCallAllowedRoutes(t *testing.T) {
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	h := s.Handler()
	for _, tool := range mcp.Tools() {
		path := tool.Path
		for _, p := range tool.Params {
			path = strings.ReplaceAll(path, "{"+p.Name+"}", "x1")
		}
		if !mcpAllowed(tool.Method, path) {
			t.Errorf("%s calls %s %s, which MCP keys may not call", tool.Name, tool.Method, path)
		}
		// The mcp module gates every tool, so its own routes count as core here.
		m, ok := moduleFor(path)
		if ok && m == features.MCP {
			m = ""
		}
		if string(m) != tool.Module {
			t.Errorf("%s is listed under module %q but %s belongs to %q", tool.Name, tool.Module, path, m)
		}
		req := httptest.NewRequest(tool.Method, path, strings.NewReader("{}"))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Errorf("%s: %s %s answered %d without a session, want 401 (route missing?)", tool.Name, tool.Method, path, rec.Code)
		}
	}
}
