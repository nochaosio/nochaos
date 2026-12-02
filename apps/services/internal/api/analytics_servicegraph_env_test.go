package api

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

// The map's Requests KPI is what the services answered, not every edge:
// database and external calls are client spans of a service already counted.
func TestGraphTotalsCountServiceSideOnly(t *testing.T) {
	nodes, _, stats := buildGraph(sampleGraph(), graphQuery{Limit: 400, Depth: 2, Direction: "both"}, 100)
	var want, wantErr, all int64
	for _, n := range nodes {
		if n.Kind == graphKindService {
			want += n.CallsIn
			wantErr += n.ErrorsIn
		}
	}
	for _, e := range sampleGraph() {
		all += e.Calls
	}
	if stats.Calls != want || stats.Errors != wantErr || stats.Calls >= all {
		t.Fatalf("stats %+v, want %d calls %d errors (all edges %d)", stats, want, wantErr, all)
	}
}

func TestDepsInEnv(t *testing.T) {
	rows := []graphEdgeRow{
		{Source: "frontend", Target: "cart", Type: graphConnRPC, Calls: 10},
		{Source: "cart", Target: "cart:redis", Type: graphConnDatabase, Calls: 7},
		{Source: "batch", Target: "cart", Type: graphConnRPC, Calls: 3},            // batch runs in staging only
		{Source: "frontend", Target: "legacy", Type: graphConnRPC, Calls: 2},       // legacy runs in staging only
		{Source: "cart", Target: "other:redis", Type: graphConnDatabase, Calls: 1}, // not cart's own node
	}
	got := depsInEnv(rows, map[string]bool{"frontend": true, "cart": true})
	if len(got) != 2 || got[0].Target != "cart" || got[1].Target != "cart:redis" {
		t.Fatalf("production edges: %+v", got)
	}
	if got := depsInEnv(rows, map[string]bool{}); len(got) != 0 {
		t.Fatalf("an environment without services has no edges: %+v", got)
	}
}

// GET /api/servicegraph?env= and /api/servicemap?env= on the trace fallback
// must not show the other environments' nodes (QA campaign 2026-11).
func TestServiceMapAndGraphFallbackHonourEnv(t *testing.T) {
	var envQueries []string
	be := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/select/jaeger/api/dependencies"):
			_, _ = io.WriteString(w, `{"data":[{"parent":"frontend","child":"cart","callCount":10},{"parent":"cart","child":"cart:redis","callCount":7},{"parent":"stg-worker","child":"stg-api","callCount":4}]}`)
		case strings.HasSuffix(r.URL.Path, "/api/v1/query"):
			q := r.URL.Query().Get("query")
			if strings.Contains(q, `deployment_environment_name="production"`) && !strings.Contains(q, "span_kind") {
				envQueries = append(envQueries, q)
				_, _ = io.WriteString(w, `{"status":"success","data":{"result":[{"metric":{"service_name":"frontend"},"value":[0,"9"]},{"metric":{"service_name":"cart"},"value":[0,"9"]}]}}`)
				return
			}
			_, _ = io.WriteString(w, `{"status":"success","data":{"result":[]}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer be.Close()
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil)), client: be.Client()}
	s.backendURL = func(component, tenant string) string { return be.URL }
	s.parseRangeFn = func(*http.Request, string) (string, error) { return "1h", nil }

	rec := httptest.NewRecorder()
	s.serviceMap(rec, httptest.NewRequest(http.MethodGet, "/api/servicemap?range=1h&env=production", nil), Session{TenantID: "abcdefgh"})
	if rec.Code != 200 || strings.Contains(rec.Body.String(), "stg-") || !strings.Contains(rec.Body.String(), `"cart:redis"`) {
		t.Fatalf("servicemap env=production: %d %s", rec.Code, rec.Body)
	}
	ctx := httptest.NewRequest(http.MethodGet, "/", nil).Context()
	rows, err := s.traceDependencies(ctx, "abcdefgh", []string{"production"}, time.Hour)
	if err != nil || len(rows) != 2 {
		t.Fatalf("graph fallback rows env=production: %+v %v", rows, err)
	}
	rows, _ = s.traceDependencies(ctx, "abcdefgh", nil, time.Hour)
	if len(rows) != 3 {
		t.Fatalf("no env keeps every edge: %+v", rows)
	}
	if len(envQueries) != 2 {
		t.Errorf("environment lookups: %v", envQueries)
	}
}

// The fallback graph takes its totals from the RED overlay, so the error
// rate KPI has a value and the Requests KPI matches the Overview.
func TestOverlayREDFillsTotals(t *testing.T) {
	be := fakeBackends(t)
	defer be.Close()
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil)), client: be.Client()}
	s.backendURL = func(component, tenant string) string { return be.URL }
	rows, err := s.traceDependencies(httptest.NewRequest(http.MethodGet, "/", nil).Context(), "abcdefgh", nil, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	nodes, _, _ := buildGraph(rows, graphQuery{Limit: 10, Depth: 2, Direction: "both"}, 3600)
	s.overlayRED(httptest.NewRequest(http.MethodGet, "/api/servicegraph?range=1h", nil), "abcdefgh", "1h", time.Hour, nodes)
	calls, _ := graphServiceTotals(nodes)
	// frontend and cart answer 5 req/s each over an hour; cart:redis is a database.
	if calls != 2*5*3600 {
		t.Fatalf("calls %d: %+v", calls, nodes)
	}
}
