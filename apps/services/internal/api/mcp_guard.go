package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/envs"
	"github.com/nochaosio/nochaos/apps/services/internal/privacy"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// What an MCP key gets on top of the read allowlist (mcp.go): an environment
// scope, the account's privacy rules applied to every answer, and an audit
// row per call (docs/mcp.md, "Security model").

// mcpEnvRoutes are the routes an environment-scoped key may call. They filter
// by the env query parameter, which checkMCP forces to the key's environment;
// the raw /api/query/* routes add the environment as a store filter, and a
// trace is only shown when one of its spans is in the environment. Every
// other route reads all environments at once and is refused to a scoped key.
var mcpEnvRoutes = map[string]bool{
	"/api/mcp/whoami": true, "/api/environments": true, "/api/health": true,
	"/api/red/overview": true, "/api/red/services": true, "/api/red/services/": true,
	"/api/servicegraph": true, "/api/errors": true, "/api/deployments": true,
	"/api/failure-patterns": true, "/api/logs/patterns": true, "/api/slos": true,
	"/api/traces/search": true, "/api/traces/": true,
	"/api/query/metrics": true, "/api/query/metrics/labels": true, "/api/query/logs": true, "/api/query/logs/fields": true,
	"/api/events/search": true, "/api/events/histogram": true,
	"/api/rum/overview": true, "/api/rum/vitals": true, "/api/rum/pages": true, "/api/rum/top": true, "/api/sessions": true,
	"/api/llm/overview": true, "/api/llm/runs": true, "/api/llm/timeline": true,
	"/api/schema/changes": true,
}

// mcpEnvAllowed reports whether a key scoped to one environment may call path.
// Entries ending in "/" admit exactly one more path segment (a service name,
// a trace id), never deeper routes such as a service's logs.
func mcpEnvAllowed(path string) bool {
	if mcpEnvRoutes[path] && !strings.HasSuffix(path, "/") {
		return true
	}
	i := strings.LastIndex(path, "/")
	if i < 0 || i == len(path)-1 {
		return false
	}
	parent := path[:i+1]
	if !mcpEnvRoutes[parent] {
		return false
	}
	// /api/traces/{id} only: /api/traces/search is listed on its own, and
	// /api/traces/operations reads every environment.
	if parent == "/api/traces/" {
		return validTraceID(path[i+1:])
	}
	return true
}

// scopeToEnv forces the env parameter of a scoped key's call to its
// environment. Asking for another environment, or for a list (env=a,b),
// even one that includes the key's own, is refused, not rewritten, so the
// model learns what the key can read and a list never widens the scope.
// Every env value of the query is checked, not only the first.
func scopeToEnv(r *http.Request, env string) error {
	q := r.URL.Query()
	for _, got := range q["env"] {
		if got == "" {
			continue
		}
		if list, err := envs.Parse(got); err != nil || len(list) != 1 || list[0] != env {
			return fmt.Errorf("this MCP key reads only the environment %q", env)
		}
	}
	q.Set("env", env)
	r.URL.RawQuery = q.Encode()
	return nil
}

// mcpEnvs is an environment-scoped MCP key's environment as a list (nil for
// a key that reads every environment).
func mcpEnvs(sess Session) []string {
	if sess.MCPEnv == "" {
		return nil
	}
	return []string{sess.MCPEnv}
}

// metricsEnvFilter and logsEnvFilter restrict raw store queries to the
// environments of list (VictoriaMetrics extra_filters[], VictoriaLogs
// extra_filters), applied by the store whatever the query says.
func metricsEnvFilter(params url.Values, list []string) {
	if f := envs.PromSelector(lEnv, list); f != "" {
		params.Add("extra_filters[]", f)
	}
}

func logsEnvFilter(params url.Values, list []string) {
	if f := envs.LogsQLFilter("deployment.environment.name", list); f != "" {
		params.Set("extra_filters", f)
	}
}

// mcpTool is the MCP tool the MCP server says a call is for (X-MCP-Tool):
// only tool-like names are kept, for the audit.
func mcpTool(h string) string {
	if len(h) == 0 || len(h) > 64 {
		return ""
	}
	for _, c := range h {
		if (c < 'a' || c > 'z') && (c < '0' || c > '9') && c != '_' {
			return ""
		}
	}
	return h
}

// mcpResponse buffers an MCP key's answer so the privacy rules can be applied
// to it before it leaves, and so its size can be audited.
type mcpResponse struct {
	header http.Header
	status int
	body   bytes.Buffer
}

func (m *mcpResponse) Header() http.Header { return m.header }
func (m *mcpResponse) WriteHeader(code int) {
	if m.status == 0 {
		m.status = code
	}
}
func (m *mcpResponse) Write(b []byte) (int, error) {
	if m.status == 0 {
		m.status = http.StatusOK
	}
	return m.body.Write(b)
}

// serveMCP runs h for an MCP key: the answer is masked with the account's
// privacy policy (also data stored before a rule existed), then sent, then
// audited. When the policy cannot be loaded nothing is sent (fail closed).
func (s *Server) serveMCP(w http.ResponseWriter, r *http.Request, sess Session, h func(http.ResponseWriter, *http.Request, Session)) {
	start := time.Now()
	buf := &mcpResponse{header: http.Header{}}
	h(buf, r, sess)
	status := buf.status
	if status == 0 {
		status = http.StatusOK
	}
	body := buf.body.Bytes()
	if status/100 == 2 && len(body) > 0 {
		m, err := s.mcpMasker(r.Context(), sess.TenantID)
		if err != nil {
			s.log.Warn("mcp privacy policy", "tenant", sess.TenantID, "err", err)
			buf.header = http.Header{}
			status, body = http.StatusServiceUnavailable, []byte(`{"error":"the account's privacy rules could not be loaded; try again in a minute"}`+"\n")
			buf.header.Set("Content-Type", "application/json")
		} else if m != nil {
			body = maskJSON(m, body)
		}
	}
	for k, v := range buf.header {
		w.Header()[k] = v
	}
	w.Header().Del("Content-Length")
	w.WriteHeader(status)
	_, _ = w.Write(body)
	s.auditMCP(sess, store.MCPCall{
		TokenID: sess.MCPTokenID, Tool: mcpTool(r.Header.Get("X-MCP-Tool")), Method: r.Method, Route: r.URL.Path,
		Status: status, DurationMS: int(time.Since(start).Milliseconds()), Bytes: len(body),
	})
}

// mcpMasker is the tenant's compiled privacy policy (nil: none).
func (s *Server) mcpMasker(ctx context.Context, tenant string) (*privacy.Masker, error) {
	if s.mcpPrivacy == nil {
		return nil, nil
	}
	return s.mcpPrivacy.Get(ctx, tenant)
}

// maskJSON applies a policy to every string of a JSON answer and drops the
// keys it removes, as the ingest edge does with attributes. A body that is
// not JSON is masked as text.
func maskJSON(m *privacy.Masker, body []byte) []byte {
	var v any
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.UseNumber()
	if err := dec.Decode(&v); err != nil {
		out, _ := m.String(string(body))
		return []byte(out)
	}
	v = maskValue(m, v, 0)
	out, err := json.Marshal(v)
	if err != nil {
		return body
	}
	return append(out, '\n')
}

func maskValue(m *privacy.Masker, v any, depth int) any {
	if depth > 64 {
		return v
	}
	switch x := v.(type) {
	case string:
		s, _ := m.String(x)
		return s
	case []any:
		for i := range x {
			x[i] = maskValue(m, x[i], depth+1)
		}
		return x
	case map[string]any:
		// Jaeger and OTLP shapes carry attributes as {"key": k, "value": v}.
		if k, ok := x["key"].(string); ok && m.Drop(k) {
			if _, has := x["value"]; has {
				x["value"] = "[REDACTED:dropped]"
			}
		}
		for k, e := range x {
			if m.Drop(k) {
				delete(x, k)
				continue
			}
			x[k] = maskValue(m, e, depth+1)
		}
		return x
	}
	return v
}

// auditMCP records one call without holding up the answer.
func (s *Server) auditMCP(sess Session, c store.MCPCall) {
	if s.mcpAudit != nil {
		s.mcpAudit(sess.TenantID, c)
		return
	}
	if s.store == nil {
		return
	}
	s.log.Info("mcp call", "tenant", sess.TenantID, "key", c.TokenID, "tool", c.Tool, "route", c.Route, "status", c.Status, "ms", c.DurationMS, "bytes", c.Bytes)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := s.store.RecordMCPCall(ctx, sess.TenantID, c); err != nil {
			s.log.Warn("mcp audit", "tenant", sess.TenantID, "err", err)
		}
	}()
}
