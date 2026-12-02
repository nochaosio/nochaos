package api

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

// The env filter takes one environment or a comma-separated list of them
// (env=production,staging). These tests show what each backend receives for
// a two-environment request, and that an invalid item is a 400 that reaches
// no backend.

// recordingBackend answers every metrics, logs, traces and ClickHouse call
// with an empty success and records the query parameters (the ClickHouse
// statement under "sql").
type recordingBackend struct {
	mu    sync.Mutex
	calls []url.Values
	paths []string
}

func (b *recordingBackend) server(t *testing.T) *Server {
	t.Helper()
	be := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		v := r.URL.Query()
		if r.Method == http.MethodPost && r.URL.Path == "/" {
			sql, _ := io.ReadAll(r.Body)
			v.Set("sql", string(sql))
		}
		b.mu.Lock()
		b.calls = append(b.calls, v)
		b.paths = append(b.paths, r.URL.Path)
		b.mu.Unlock()
		switch {
		case strings.HasPrefix(r.URL.Path, "/api/v1/"):
			_, _ = io.WriteString(w, `{"status":"success","data":{"resultType":"vector","result":[]}}`)
		case strings.HasPrefix(r.URL.Path, "/select/jaeger/"):
			_, _ = io.WriteString(w, `{"data":[]}`)
		case strings.HasPrefix(r.URL.Path, "/select/logsql/"):
			_, _ = io.WriteString(w, "")
		case r.URL.Path == "/":
			_, _ = io.WriteString(w, `{"meta":[],"data":[],"rows":0}`)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(be.Close)
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil)), client: be.Client()}
	s.backendURL = func(component, tenant string) string { return be.URL }
	s.parseRangeFn = func(*http.Request, string) (string, error) { return "1h", nil }
	return s
}

func (b *recordingBackend) all(key string) []string {
	b.mu.Lock()
	defer b.mu.Unlock()
	var out []string
	for _, c := range b.calls {
		out = append(out, c[key]...)
	}
	return out
}

func (b *recordingBackend) count() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.calls)
}

const twoEnvProm = `deployment_environment_name=~"production|staging"`

// PromQL: every RED query carries a regexp matcher over the sorted list,
// whatever order and spacing the request used.
func TestREDWithTwoEnvironments(t *testing.T) {
	for _, h := range []struct {
		name string
		fn   func(*Server) func(http.ResponseWriter, *http.Request, Session)
	}{
		{"services", func(s *Server) func(http.ResponseWriter, *http.Request, Session) { return s.redServices }},
		{"overview", func(s *Server) func(http.ResponseWriter, *http.Request, Session) { return s.redOverview }},
		{"servicemap", func(s *Server) func(http.ResponseWriter, *http.Request, Session) { return s.serviceMap }},
		{"anomalies", func(s *Server) func(http.ResponseWriter, *http.Request, Session) { return s.anomaliesList }},
		{"hosts", func(s *Server) func(http.ResponseWriter, *http.Request, Session) { return s.infraHosts }},
	} {
		b := &recordingBackend{}
		s := b.server(t)
		rec, _ := call(h.fn(s), "/x?range=1h&env="+url.QueryEscape("staging, production"))
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", h.name, rec.Code, rec.Body)
		}
		qs := b.all("query")
		if len(qs) == 0 {
			t.Fatalf("%s: no query", h.name)
		}
		for _, q := range qs {
			// PromQL matcher, or the LogsQL filter for the logs store
			if !strings.Contains(q, twoEnvProm) && !strings.HasPrefix(q, `deployment.environment.name:in("production","staging") |`) {
				t.Errorf("%s: query not scoped to both environments: %s", h.name, q)
			}
		}
	}
}

// One environment keeps the exact matcher it always had.
func TestREDWithOneEnvironmentIsUnchanged(t *testing.T) {
	b := &recordingBackend{}
	s := b.server(t)
	if rec, _ := call(s.redServices, "/api/red/services?range=1h&env=production"); rec.Code != http.StatusOK {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	for _, q := range b.all("query") {
		if !strings.Contains(q, `deployment_environment_name="production"`) || strings.Contains(q, "deployment_environment_name=~") {
			t.Errorf("one environment: %s", q)
		}
	}
}

// The RED caches key on the normalized list, so both spellings share one entry.
func TestREDCacheKeyIsNormalized(t *testing.T) {
	s := (&recordingBackend{}).server(t)
	s.redCache = newREDCache(s)
	for _, env := range []string{"staging,production", " production ,staging,production"} {
		rec, _ := call(s.redServices, "/api/red/services?range=1h&env="+url.QueryEscape(env))
		if rec.Code != http.StatusOK {
			t.Fatalf("%q: %d", env, rec.Code)
		}
	}
	if n := s.redCache.Len(); n != 1 {
		t.Fatalf("cache entries %d, want 1", n)
	}
}

// VictoriaMetrics extra_filters[] for the raw metrics query.
func TestQueryMetricsWithTwoEnvironments(t *testing.T) {
	var seen url.URL
	s := metricsBackend(t, 1, &seen)
	if rec, _ := call(s.queryMetrics, "/api/query/metrics?query=up&env=staging,production"); rec.Code != http.StatusOK {
		t.Fatalf("status %d %s", rec.Code, rec.Body)
	}
	if got := seen.Query()["extra_filters[]"]; len(got) != 1 || got[0] != "{"+twoEnvProm+"}" {
		t.Fatalf("extra_filters = %v", got)
	}
}

// The raw logs query, its field lists and the metric label lists honour the
// environment picker like the metrics query: a store-side filter the query
// text cannot escape. Without env they read every environment.
func TestRawQueriesHonourTheEnvironment(t *testing.T) {
	var mu sync.Mutex
	var seen []url.Values
	be := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		seen = append(seen, r.URL.Query())
		mu.Unlock()
		switch {
		case r.URL.Path == "/select/logsql/query":
			_, _ = io.WriteString(w, `{"_msg":"hello"}`+"\n")
		case strings.HasPrefix(r.URL.Path, "/select/logsql/"):
			_, _ = io.WriteString(w, `{"values":[]}`)
		default:
			_, _ = io.WriteString(w, `{"status":"success","data":[]}`)
		}
	}))
	t.Cleanup(be.Close)
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil)), client: be.Client()}
	s.backendURL = func(string, string) string { return be.URL }
	s.parseRangeFn = func(*http.Request, string) (string, error) { return "1h", nil }
	for _, c := range []struct {
		h    func(http.ResponseWriter, *http.Request, Session)
		path string
	}{
		{s.queryLogs, "/api/query/logs?query=*&env=staging,production"},
		{s.queryLogFields, "/api/query/logs/fields?env=staging,production"},
		{s.queryMetricLabels, "/api/query/metrics/labels?env=staging,production"},
		{s.queryLogs, "/api/query/logs?query=*"},
	} {
		if rec, _ := call(c.h, c.path); rec.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", c.path, rec.Code, rec.Body)
		}
	}
	if got := seen[0].Get("extra_filters"); got != `deployment.environment.name:in("production","staging")` {
		t.Errorf("logs: %q", got)
	}
	if got := seen[1].Get("extra_filters"); got != `deployment.environment.name:in("production","staging")` {
		t.Errorf("log fields: %q", got)
	}
	if got := seen[2]["extra_filters[]"]; len(got) != 1 || got[0] != "{"+twoEnvProm+"}" {
		t.Errorf("metric labels: %v", got)
	}
	if got := seen[3].Get("extra_filters"); got != "" {
		t.Errorf("no env must read every environment: %q", got)
	}
	if rec, _ := call(s.queryLogs, "/api/query/logs?query=*&env=bad%20name"); rec.Code != http.StatusBadRequest {
		t.Errorf("invalid env: %d", rec.Code)
	}
}

// LogsQL: the service logs filter is one in() over both environments.
func TestServiceLogsWithTwoEnvironments(t *testing.T) {
	b := &corrBackend{logsBody: `{"_time":"t1","_msg":"hello","service.name":"api"}` + "\n"}
	s := corrServer(t, b, time.Now())
	if code := corrGet(t, s.serviceLogs, "GET /api/red/services/{name}/logs", "/api/red/services/api/logs?env=staging,production", nil); code != 200 {
		t.Fatalf("status %d", code)
	}
	if len(b.logQueries) == 0 {
		t.Fatal("no logs query")
	}
	// The page of lines (the coverage count is per service, as before).
	if q := b.logQueries[0].Get("query"); !strings.Contains(q, `"deployment.environment.name":in("production","staging")`) || !strings.Contains(q, "sort by") {
		t.Errorf("logs query %s", q)
	}
}

// LogsQL through POST /api/query/oql: the env field of the body is a list too.
func TestOQLWithTwoEnvironments(t *testing.T) {
	b := &recordingBackend{}
	s := b.server(t)
	rec := httptest.NewRecorder()
	s.oqlQuery(rec, httptest.NewRequest(http.MethodPost, "/api/query/oql",
		strings.NewReader(`{"query":"count() FROM logs WHERE level = 'error'","range":"1h","env":"staging,production"}`)), Session{TenantID: "abcdefgh"})
	if rec.Code != http.StatusOK {
		t.Fatalf("logs: %d %s", rec.Code, rec.Body)
	}
	if qs := b.all("query"); len(qs) == 0 || !strings.Contains(qs[0], `deployment.environment.name:in("production","staging")`) {
		t.Fatalf("logs query %v", qs)
	}

	// Events: one bound parameter per environment, no name in the SQL text.
	b = &recordingBackend{}
	s = b.server(t)
	rec = httptest.NewRecorder()
	s.oqlQuery(rec, httptest.NewRequest(http.MethodPost, "/api/query/oql",
		strings.NewReader(`{"query":"count() FROM events BY type","range":"1h","env":"staging,production"}`)), Session{TenantID: "abcdefgh"})
	if rec.Code != http.StatusOK {
		t.Fatalf("events: %d %s", rec.Code, rec.Body)
	}
	sql := b.all("sql")
	if len(sql) != 1 || !strings.Contains(sql[0], "environment IN ({p") || strings.Contains(sql[0], "production") {
		t.Fatalf("events sql %v", sql)
	}
	params := strings.Join(append(b.all("param_p0"), b.all("param_p1")...), ",")
	if params != "production,staging" {
		t.Fatalf("events params %q", params)
	}

	// An invalid item is a 400 and reaches no backend.
	for _, env := range []string{`production,a\"|b`, "production,Staging", "a,b c"} {
		b = &recordingBackend{}
		s = b.server(t)
		rec = httptest.NewRecorder()
		s.oqlQuery(rec, httptest.NewRequest(http.MethodPost, "/api/query/oql",
			strings.NewReader(`{"query":"count() FROM logs","range":"1h","env":"`+env+`"}`)), Session{TenantID: "abcdefgh"})
		if rec.Code != http.StatusBadRequest || b.count() != 0 {
			t.Errorf("env %q: %d (%d backend calls) %s", env, rec.Code, b.count(), rec.Body)
		}
	}
}

// ClickHouse: the events explorer binds each environment as a parameter.
func TestEventsWithTwoEnvironments(t *testing.T) {
	var calls []url.Values
	s := fakeClickHouse(t, 0, "", &calls)
	rec, _ := search(s, "env=staging,production&limit=10")
	if rec.Code != 200 || len(calls) == 0 {
		t.Fatalf("code %d, %d calls: %s", rec.Code, len(calls), rec.Body)
	}
	c := calls[0]
	if !strings.Contains(c.Get("sql"), "environment IN ({env0:String}, {env1:String})") || c.Get("param_env0") != "production" || c.Get("param_env1") != "staging" {
		t.Fatalf("sql %s params %v", c.Get("sql"), c)
	}
	if strings.Contains(c.Get("sql"), "'production'") {
		t.Fatalf("a name reached the SQL text: %s", c.Get("sql"))
	}
	// One environment keeps the single parameter.
	calls = nil
	search(s, "env=production&limit=10")
	if !strings.Contains(calls[0].Get("sql"), "environment = {env:String}") || calls[0].Get("param_env") != "production" {
		t.Fatalf("one env: %v", calls[0])
	}
	// An invalid item is a 400 with no statement run.
	calls = nil
	rec, _ = search(s, "env="+url.QueryEscape(`production,x') OR 1=1 --`))
	if rec.Code != http.StatusBadRequest || len(calls) != 0 {
		t.Fatalf("invalid env: %d, %d calls", rec.Code, len(calls))
	}
}

// Every list-filtering handler answers 400 for an invalid item before it
// reads anything (the SQL ones would panic here: the server has no database).
func TestInvalidEnvironmentItemIs400(t *testing.T) {
	b := &recordingBackend{}
	s := b.server(t)
	handlers := map[string]func(http.ResponseWriter, *http.Request, Session){
		"red services": s.redServices, "red overview": s.redOverview, "servicemap": s.serviceMap,
		"servicegraph": s.serviceGraph, "deployments": s.deploymentsList, "errors": s.errorsList,
		"failure patterns": s.failurePatternsList, "log patterns": s.logPatternsList, "slos": s.slosList,
		"schema changes": s.schemaChanges, "schema attributes": s.schemaAttributes, "traces": s.traceSearch,
		"events": s.eventsSearch, "metrics": s.queryMetrics, "hosts": s.infraHosts, "kubernetes": s.infraKubernetes,
		"anomalies": s.anomaliesList, "rum overview": s.rumOverview, "sessions": s.sessionsSearch, "llm overview": s.llmOverview,
	}
	for _, env := range []string{`production,a"|b`, "a,b c", "production,Staging", "production,s"} {
		for name, h := range handlers {
			rec, body := call(h, "/x?range=1h&service=api&query=up&source=a&target=b&env="+url.QueryEscape(env))
			if rec.Code != http.StatusBadRequest || !strings.Contains(body["error"].(string), "env must be") {
				t.Errorf("%s, env %q: %d %s", name, env, rec.Code, rec.Body)
			}
		}
	}
	if b.count() != 0 {
		t.Errorf("an invalid env reached a backend %d times", b.count())
	}
}

// An environment-scoped MCP key is never widened by a list, even one that
// holds its own environment.
func TestScopedKeyRefusesEnvironmentLists(t *testing.T) {
	for _, q := range []string{"env=production,staging", "env=staging,production", "env=production&env=staging", "env=" + url.QueryEscape(`production"`)} {
		r := httptest.NewRequest("GET", "/api/red/services?"+q, nil)
		if err := scopeToEnv(r, "production"); err == nil {
			t.Errorf("%s: accepted (%s)", q, r.URL.RawQuery)
		}
	}
	for _, q := range []string{"", "env=production", "env=+production+", "env=production,production"} {
		r := httptest.NewRequest("GET", "/api/red/services?"+q, nil)
		if err := scopeToEnv(r, "production"); err != nil || r.URL.Query().Get("env") != "production" || len(r.URL.Query()["env"]) != 1 {
			t.Errorf("%q: %v %s", q, err, r.URL.RawQuery)
		}
	}
}

// The endpoints of a service carry the environment when one is selected, and
// none when the rows add up several.
func TestREDServiceEndpointsCarryTheEnvironment(t *testing.T) {
	be := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"status":"success","data":{"resultType":"vector","result":[{"metric":{"span_name":"GET /products"},"value":[1700000000,"2"]}]}}`)
	}))
	t.Cleanup(be.Close)
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil)), client: be.Client()}
	s.backendURL = func(component, tenant string) string { return be.URL }
	s.parseRangeFn = func(*http.Request, string) (string, error) { return "1h", nil }
	for env, want := range map[string]string{"demo": "demo", "demo,production": ""} {
		req := httptest.NewRequest(http.MethodGet, "/api/red/services/frontend?range=1h&env="+url.QueryEscape(env), nil)
		req.SetPathValue("name", "frontend")
		rec := httptest.NewRecorder()
		s.redService(rec, req, Session{TenantID: "abcdefgh"})
		var body struct {
			Endpoints []struct{ Endpoint, Environment string }
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || rec.Code != http.StatusOK || len(body.Endpoints) == 0 {
			t.Fatalf("env=%s: %d %s", env, rec.Code, rec.Body)
		}
		if got := body.Endpoints[0].Environment; got != want || body.Endpoints[0].Endpoint != "GET /products" {
			t.Fatalf("env=%s: endpoint %+v, want environment %q", env, body.Endpoints[0], want)
		}
	}
}
