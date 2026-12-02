package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/open-feature/go-sdk/openfeature"
	"github.com/open-feature/go-sdk/openfeature/memprovider"
	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/mcp"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/privacy"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/internal/tokens"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

// mcpServer is a Server that resolves one MCP key (scoped to env when set),
// with the mcp module on, and records the audit rows it would write.
type mcpTestServer struct {
	*Server
	key   string
	mu    sync.Mutex
	audit []store.MCPCall
}

func newMCPServer(t *testing.T, env string) *mcpTestServer {
	t.Helper()
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	on := memprovider.InMemoryFlag{State: memprovider.Enabled, DefaultVariant: "on", Variants: map[string]any{"on": true, "off": false}}
	if err := openfeature.SetNamedProviderAndWait(t.Name(), memprovider.NewInMemoryProvider(map[string]memprovider.InMemoryFlag{features.MCP.Key(): on})); err != nil {
		t.Fatal(err)
	}
	s := New(Config{Edition: edition.Cloud, Features: features.New(openfeature.NewClient(t.Name()), time.Minute)}, nil, rdb, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	s.roles = newRoleCache(func(context.Context, string, string) (string, error) { return store.RoleOwner, nil })
	s.subject = func(context.Context, Session) (features.Subject, error) {
		return features.Subject{Plan: "pro", Kind: "personal"}, nil
	}
	s.parseRangeFn = func(*http.Request, string) (string, error) { return "1h", nil }
	plain, hash, _ := tokens.GenerateMCP()
	ts := &mcpTestServer{Server: s, key: plain}
	s.mcpLookup = func(_ context.Context, h string) (store.MCPToken, error) {
		if h != hash {
			return store.MCPToken{}, store.ErrNotFound
		}
		return store.MCPToken{ID: "k1", TenantID: "t1", UserID: "u1", CreatedBy: "alice", Environment: env}, nil
	}
	s.mcpAudit = func(_ string, c store.MCPCall) {
		ts.mu.Lock()
		ts.audit = append(ts.audit, c)
		ts.mu.Unlock()
	}
	return ts
}

func (ts *mcpTestServer) do(t *testing.T, h http.Handler, method, path string, hdr map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader("{}"))
	req.Header.Set("Authorization", "Bearer "+ts.key)
	req.Header.Set("Content-Type", "application/json")
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

// authedRoutes lists every route that takes a session (and so an MCP key),
// with its placeholders filled in.
func authedRoutes(t *testing.T) [][2]string {
	t.Helper()
	s := New(Config{Edition: edition.Cloud}, nil, nil, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	var out [][2]string
	placeholder := regexp.MustCompile(`\{[^}]+\}`)
	s.routeSeen = func(pattern string, _, inner any) {
		if inner == nil {
			return // public: no session, no MCP key
		}
		method, path, ok := strings.Cut(pattern, " ")
		if !ok {
			method, path = "GET", pattern
		}
		path = placeholder.ReplaceAllStringFunc(path, func(p string) string {
			if p == "{id}" && strings.HasPrefix(path, "/api/traces/") {
				return "0123456789abcdef0123456789abcdef"
			}
			return "x1"
		})
		path = strings.TrimSuffix(path, "{$}")
		out = append(out, [2]string{method, path})
	}
	_ = s.Handler()
	return out
}

// mcpReadRoutes is every route an MCP key may call, pinned: adding a route
// to the allowlist (mcpReadPrefixes) is a reviewed change of this list.
var mcpReadRoutes = []string{
	"GET /api/alerts", "GET /api/alerts/history", "GET /api/alerts/summary", "GET /api/alerts/x1", "GET /api/alerts/x1/history",
	"GET /api/deployments", "GET /api/deployments/x1", "GET /api/environments", "GET /api/errors", "GET /api/errors/x1",
	"GET /api/events/facets", "GET /api/events/histogram", "GET /api/events/search",
	"GET /api/failure-patterns", "GET /api/failure-patterns/x1", "GET /api/health",
	"GET /api/infra/hosts", "GET /api/infra/hosts/x1", "GET /api/infra/kubernetes", "GET /api/insights",
	"GET /api/llm/overview", "GET /api/llm/runs", "GET /api/llm/timeline",
	"GET /api/logs/patterns", "GET /api/logs/patterns/x1", "GET /api/mcp/whoami",
	"GET /api/query/logs", "GET /api/query/logs/fields", "GET /api/query/metrics", "GET /api/query/metrics/labels",
	"GET /api/red/overview", "GET /api/red/services", "GET /api/red/services/x1", "GET /api/red/services/x1/logs",
	"GET /api/rum/attributes", "GET /api/rum/overview", "GET /api/rum/pages", "GET /api/rum/top", "GET /api/rum/vitals",
	"GET /api/schema/attributes", "GET /api/schema/changes", "GET /api/servicegraph", "GET /api/servicegraph/edge", "GET /api/servicemap",
	"GET /api/sessions", "GET /api/sessions/x1", "GET /api/slos", "GET /api/slos/x1",
	"GET /api/traces/0123456789abcdef0123456789abcdef", "GET /api/traces/0123456789abcdef0123456789abcdef/logs", "GET /api/traces/0123456789abcdef0123456789abcdef/metrics",
	"GET /api/traces/operations", "GET /api/traces/search", "GET /api/traces/services",
	"GET /api/usage", "GET /api/usage/history",
	"POST /api/events/sql",
}

// Least privilege, over every route the API has: an MCP key gets 403 on
// anything outside the read allowlist (writes, admin, members, keys,
// privacy, replay, embedded UIs), and the allowlist is exactly the pinned list.
func TestMCPKeysCannotReachNonReadRoutes(t *testing.T) {
	ts := newMCPServer(t, "")
	h := ts.Handler()
	routes := authedRoutes(t)
	if len(routes) < 100 {
		t.Fatalf("only %d authed routes found: the route walk is broken", len(routes))
	}
	var allowed []string
	for _, rt := range routes {
		method, path := rt[0], rt[1]
		if mcpAllowed(method, path) {
			allowed = append(allowed, method+" "+path)
			if method != http.MethodGet && method != http.MethodHead && !mcpReadPosts[path] {
				t.Errorf("%s %s: MCP keys may only read", method, path)
			}
			continue
		}
		rec := ts.do(t, h, method, path, nil)
		if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "read-only") {
			t.Errorf("%s %s with an MCP key: %d %s, want 403", method, path, rec.Code, strings.TrimSpace(rec.Body.String()))
		}
	}
	sort.Strings(allowed)
	want := append([]string(nil), mcpReadRoutes...)
	sort.Strings(want)
	if strings.Join(allowed, "\n") != strings.Join(want, "\n") {
		t.Errorf("routes an MCP key may call changed (review, then update mcpReadRoutes):\n got: %q\nwant: %q", allowed, want)
	}
	// Refused calls are audited, so the owner sees what a key tried.
	if len(ts.audit) == 0 || ts.audit[0].Status != http.StatusForbidden || ts.audit[0].TokenID != "k1" {
		t.Errorf("refused calls must be audited: %v", ts.audit)
	}
}

func TestMCPEnvAllowed(t *testing.T) {
	for path, want := range map[string]bool{
		"/api/red/services":            true,
		"/api/red/services/checkout":   true,
		"/api/red/services/x/logs":     false,
		"/api/traces/search":           true,
		"/api/traces/0123456789abcdef": true,
		"/api/traces/operations":       false,
		"/api/traces/abc/logs":         false,
		"/api/query/logs":              true,
		"/api/errors":                  true,
		"/api/errors/fp1":              false,
		"/api/servicemap":              false,
		"/api/events/facets":           false,
		"/api/events/sql":              false,
		"/api/usage":                   false,
		"/api/insights":                false,
		"/api/alerts":                  false,
		"/api/infra/hosts":             false,
		"/api/mcp/whoami":              true,
	} {
		if got := mcpEnvAllowed(path); got != want {
			t.Errorf("%s: %v, want %v", path, got, want)
		}
	}
	// Every env route is also an MCP read route.
	for p := range mcpEnvRoutes {
		probe := p
		if strings.HasSuffix(p, "/") {
			probe += "0123456789abcdef"
		}
		if !mcpAllowed(http.MethodGet, probe) {
			t.Errorf("%s is env-scoped but not an MCP read route", p)
		}
	}
}

// Each tool's AllEnvs agrees with the API: a scoped key is offered exactly
// the tools whose routes it may call.
func TestToolsAgreeWithEnvironmentScope(t *testing.T) {
	for _, tool := range mcp.Tools() {
		path := tool.Path
		for _, p := range tool.Params {
			v := "x1"
			if p.Name == "trace_id" {
				v = "0123456789abcdef0123456789abcdef"
			}
			path = strings.ReplaceAll(path, "{"+p.Name+"}", v)
		}
		if mcpEnvAllowed(path) == tool.AllEnvs {
			t.Errorf("%s (%s): AllEnvs=%v but the API scope allows=%v", tool.Name, path, tool.AllEnvs, mcpEnvAllowed(path))
		}
	}
}

func TestScopedKeyStaysInItsEnvironment(t *testing.T) {
	ts := newMCPServer(t, "production")
	h := ts.Handler()
	for _, path := range []string{"/api/usage", "/api/insights", "/api/errors/fp1", "/api/servicemap", "/api/alerts", "/api/traces/operations?service=a"} {
		rec := ts.do(t, h, "GET", path, nil)
		if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), `only the environment \"production\"`) {
			t.Errorf("%s: %d %s", path, rec.Code, rec.Body)
		}
	}
	rec := ts.do(t, h, "GET", "/api/red/services?env=staging", nil)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("another environment: %d %s", rec.Code, rec.Body)
	}
	// The env parameter is forced, so a call without it reads production only.
	r := httptest.NewRequest("GET", "/api/red/services?range=1h", nil)
	if err := scopeToEnv(r, "production"); err != nil || r.URL.Query().Get("env") != "production" {
		t.Fatalf("scope: %v %s", err, r.URL.RawQuery)
	}

	// Raw queries carry the environment as a store-side filter.
	var mu sync.Mutex
	var seen []url.Values
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		seen = append(seen, r.URL.Query())
		mu.Unlock()
		switch {
		case strings.HasPrefix(r.URL.Path, "/select/jaeger/api/traces/"):
			_, _ = w.Write([]byte(`{"data":[{"traceID":"0123456789abcdef0123456789abcdef","spans":[],"processes":{"p1":{"serviceName":"a","tags":[{"key":"deployment.environment.name","value":"staging"}]}}}]}`))
		case strings.HasPrefix(r.URL.Path, "/select/logsql/"):
			_, _ = w.Write([]byte(`{"_msg":"hello"}` + "\n"))
		default:
			_, _ = w.Write([]byte(`{"status":"success","data":{"resultType":"vector","result":[]}}`))
		}
	}))
	defer backend.Close()
	ts.backendURL = func(string, string) string { return backend.URL }
	for _, path := range []string{"/api/query/logs?query=*", "/api/query/metrics?query=up&instant=true"} {
		if rec := ts.do(t, h, "GET", path, nil); rec.Code != 200 {
			t.Fatalf("%s: %d %s", path, rec.Code, rec.Body)
		}
	}
	if got := seen[0].Get("extra_filters"); got != `deployment.environment.name:="production"` {
		t.Errorf("logs filter: %q", got)
	}
	if got := seen[1]["extra_filters[]"]; len(got) != 1 || got[0] != `{deployment_environment_name="production"}` {
		t.Errorf("metrics filter: %q", got)
	}
	// A trace of another environment is not found.
	if rec := ts.do(t, h, "GET", "/api/traces/0123456789abcdef0123456789abcdef", nil); rec.Code != http.StatusNotFound {
		t.Fatalf("staging trace with a production key: %d %s", rec.Code, rec.Body)
	}
}

func TestMCPRateLimitPerKey(t *testing.T) {
	ts := newMCPServer(t, "")
	sess := Session{TenantID: "t1", UserID: "u1", MCP: true, MCPTokenID: "k1"}
	for i := 1; i <= mcpCallsPerMinute+1; i++ {
		rec := httptest.NewRecorder()
		ok := ts.checkMCP(rec, httptest.NewRequest("GET", "/api/red/services", nil), &sess)
		if i <= mcpCallsPerMinute && !ok {
			t.Fatalf("call %d refused: %d %s", i, rec.Code, rec.Body)
		}
		if i == mcpCallsPerMinute+1 && (ok || rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "") {
			t.Fatalf("call %d: ok=%v %d", i, ok, rec.Code)
		}
	}
	// Another key has its own budget.
	other := Session{TenantID: "t1", UserID: "u1", MCP: true, MCPTokenID: "k2"}
	if !ts.checkMCP(httptest.NewRecorder(), httptest.NewRequest("GET", "/api/red/services", nil), &other) {
		t.Fatal("the limit is per key")
	}
}

func TestReadOnlyNeverIssuesMCPKeys(t *testing.T) {
	ts := newMCPServer(t, "")
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/api/mcp/tokens", strings.NewReader(`{"name":"x"}`))
	ts.mcpTokenCreate(rec, req, Session{TenantID: "t1", UserID: "u1", ReadOnly: true, Role: store.RoleOwner})
	if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "read-only") {
		t.Fatalf("read-only create: %d %s", rec.Code, rec.Body)
	}
	// And a read-only session is a viewer, which cannot create keys anyway.
	if need := requiredRole("POST", "/api/mcp/tokens"); store.RoleAtLeast(store.RoleViewer, need) {
		t.Fatalf("viewers must not create MCP keys (needs %s)", need)
	}
}

func TestMCPExpiryChoices(t *testing.T) {
	ts := newMCPServer(t, "")
	for _, body := range []string{`{"name":"x","expires_in_days":365}`, `{"name":"x","expires_in_days":0}`, `{"name":"","expires_in_days":7}`} {
		rec := httptest.NewRecorder()
		ts.mcpTokenCreate(rec, httptest.NewRequest("POST", "/api/mcp/tokens", strings.NewReader(body)), Session{TenantID: "t1", UserID: "u1", Role: store.RoleOwner})
		if rec.Code != http.StatusBadRequest {
			t.Errorf("%s: %d %s", body, rec.Code, rec.Body)
		}
	}
}

// The account's privacy rules apply to what MCP returns, also to data stored
// before a rule existed, and the answer is withheld when they cannot be loaded.
func TestMCPAnswersFollowPrivacyRules(t *testing.T) {
	ts := newMCPServer(t, "")
	policy, _ := json.Marshal(privacy.Policy{Rules: []privacy.Rule{{Name: "email", Detector: privacy.Email, Action: privacy.Mask, Enabled: true}}, DropKeys: []string{"user.ssn"}})
	fail := false
	ts.mcpPrivacy = privacy.NewCache(func(context.Context, string) ([]byte, error) {
		if fail {
			return nil, errors.New("db down")
		}
		return policy, nil
	})
	ts.mcpPrivacy.TTL = time.Nanosecond
	ts.mcpPrivacy.Stale = time.Nanosecond
	h := func(w http.ResponseWriter, _ *http.Request, _ Session) {
		writeJSON(w, http.StatusOK, map[string]any{"result": []any{
			map[string]any{"_msg": "login failed for ana@example.com", "user.ssn": "123"},
			map[string]any{"key": "user.ssn", "value": "123"},
		}})
	}
	sess := Session{TenantID: "t1", MCP: true, MCPTokenID: "k1"}
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/api/query/logs", nil)
	req.Header.Set("X-MCP-Tool", "query_logs")
	ts.serveMCP(rec, req, sess, h)
	body := rec.Body.String()
	if rec.Code != 200 || strings.Contains(body, "ana@example.com") || !strings.Contains(body, "[REDACTED:email]") || strings.Contains(body, "123") {
		t.Fatalf("not masked: %d %s", rec.Code, body)
	}
	// Audited: key, tool, route, status, size; never the query or the answer.
	c := ts.audit[len(ts.audit)-1]
	if c.TokenID != "k1" || c.Tool != "query_logs" || c.Route != "/api/query/logs" || c.Status != 200 || c.Bytes != len(body) {
		t.Fatalf("audit %+v", c)
	}
	fail = true
	time.Sleep(time.Millisecond)
	rec = httptest.NewRecorder()
	ts.serveMCP(rec, httptest.NewRequest("GET", "/api/query/logs", nil), sess, h)
	if rec.Code != http.StatusServiceUnavailable || strings.Contains(rec.Body.String(), "example.com") {
		t.Fatalf("policy unavailable must fail closed: %d %s", rec.Code, rec.Body)
	}
}

func TestMCPToolHeaderIsSanitised(t *testing.T) {
	for in, want := range map[string]string{"list_services": "list_services", "x; DROP": "", "<script>": "", strings.Repeat("a", 65): ""} {
		if got := mcpTool(in); got != want {
			t.Errorf("%q: %q", in, got)
		}
	}
}
