package api

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

// hist builds a histogram with n observations in the bucket of upper bound ms.
func hist(ms float64, n int64) histogram {
	h := make(histogram, len(latencyBoundsMS)+1)
	for i, b := range latencyBoundsMS {
		if ms <= b {
			h[i] = n
			return h
		}
	}
	h[len(latencyBoundsMS)] = n
	return h
}

func sampleGraph() []graphEdgeRow {
	return []graphEdgeRow{
		{Source: "user", Target: "frontend", Type: graphConnUser, Calls: 1000, Errors: 10, ServerHist: hist(100, 1000), ServerSum: 80000},
		{Source: "frontend", Target: "checkout", Type: graphConnRPC, Calls: 400, Errors: 40, ClientHist: hist(250, 400), ServerHist: hist(100, 400), ClientSum: 80000, ServerSum: 30000},
		{Source: "frontend", Target: "catalog", Type: graphConnRPC, Calls: 600, ClientHist: hist(25, 600), ServerHist: hist(10, 600)},
		{Source: "checkout", Target: "payment", Type: graphConnRPC, Calls: 300, Errors: 60, ClientHist: hist(1000, 300), ServerHist: hist(500, 300)},
		{Source: "checkout", Target: "postgresql", Type: graphConnDatabase, Calls: 900, ClientHist: hist(5, 900)},
		{Source: "payment", Target: "api.payments.example", Type: graphConnVirtual, Calls: 290, Errors: 1, ClientHist: hist(250, 290)},
		{Source: "checkout", Target: "fraud", Type: graphConnMessaging, Calls: 280, ClientHist: hist(5, 280), ServerHist: hist(50, 280)},
	}
}

func byName(nodes []GraphNode) map[string]GraphNode {
	m := map[string]GraphNode{}
	for _, n := range nodes {
		m[n.Name] = n
	}
	return m
}

func TestParseGraphQuery(t *testing.T) {
	q, err := parseGraphQuery(url.Values{})
	if err != nil || q.Depth != 2 || q.Direction != "both" || q.Limit != graphDefaultLimit {
		t.Fatalf("defaults: %+v %v", q, err)
	}
	q, err = parseGraphQuery(url.Values{"limit": {"5000"}, "depth": {"5"}, "direction": {"upstream"}, "service": {" cart "}})
	if err != nil || q.Limit != graphMaxLimit || q.Depth != 5 || q.Direction != "upstream" || q.Service != "cart" {
		t.Fatalf("caps: %+v %v", q, err)
	}
	for _, bad := range []url.Values{
		{"depth": {"0"}}, {"depth": {"6"}}, {"depth": {"x"}}, {"direction": {"sideways"}},
		{"limit": {"0"}}, {"limit": {"-1"}}, {"service": {strings.Repeat("a", graphNameMax+1)}},
	} {
		if _, err := parseGraphQuery(bad); err == nil {
			t.Errorf("%v must be rejected", bad)
		}
	}
}

func TestGraphNodeKinds(t *testing.T) {
	k := graphNodeKinds(sampleGraph())
	want := map[string]string{
		"user": graphKindUser, "frontend": graphKindService, "checkout": graphKindService, "payment": graphKindService,
		"postgresql": graphKindDatabase, "api.payments.example": graphKindExternal, "fraud": graphKindService, "catalog": graphKindService,
	}
	for n, kind := range want {
		if k[n] != kind {
			t.Errorf("%s: kind %q, want %q", n, k[n], kind)
		}
	}
	// A real service that happens to be called "user" stays a service.
	k = graphNodeKinds([]graphEdgeRow{{Source: "user", Target: "user", Type: graphConnUser}, {Source: "user", Target: "db", Type: graphConnDatabase}})
	if k["user"] != graphKindService {
		t.Errorf("service named user: %q", k["user"])
	}
}

func TestBuildGraphStatsAndLatencySides(t *testing.T) {
	nodes, edges, stats := buildGraph(sampleGraph(), graphQuery{Limit: 400, Depth: 2, Direction: "both"}, 100)
	if stats.Nodes != 8 || stats.Edges != 7 || stats.Truncated {
		t.Fatalf("stats %+v", stats)
	}
	if edges[0].Source != "user" || edges[0].Calls != 1000 {
		t.Errorf("edges must be sorted by calls: %+v", edges[0])
	}
	m := byName(nodes)
	co := m["checkout"]
	if co.CallsIn != 400 || co.ErrorsIn != 40 || co.CallsOut != 300+900+280 || co.InDegree != 1 || co.OutDegree != 3 {
		t.Errorf("checkout counts: %+v", co)
	}
	if co.RPS != 4 || co.ErrorRate != 0.1 || co.Health != "error" {
		t.Errorf("checkout rates: %+v", co)
	}
	// Node latency is the server side of its inbound edges (50..100 ms bucket).
	if co.P95 <= 50 || co.P95 > 100 {
		t.Errorf("checkout p95 %v should come from the server side", co.P95)
	}
	// A database has no server side: the callers' view is used.
	if pg := m["postgresql"]; pg.P95 <= 0 || pg.P95 > 5 || pg.Health != "ok" || pg.Kind != graphKindDatabase {
		t.Errorf("postgresql %+v", pg)
	}
	if u := m["user"]; u.Health != "unknown" || u.CallsIn != 0 {
		t.Errorf("user node %+v", u)
	}
	for _, e := range edges {
		if e.Source == "frontend" && e.Target == "checkout" {
			if e.ClientP95 <= e.ServerP95 || e.ClientAvg != 200 || e.ServerAvg != 75 || e.ErrorRate != 0.1 || e.RPS != 4 {
				t.Errorf("client vs server latency: %+v", e)
			}
		}
	}
}

func TestBuildGraphFocusDepthAndDirection(t *testing.T) {
	rows := sampleGraph()
	names := func(nodes []GraphNode) string {
		var s []string
		for _, n := range nodes {
			s = append(s, n.Name)
		}
		return strings.Join(s, ",")
	}
	nodes, edges, _ := buildGraph(rows, graphQuery{Service: "checkout", Depth: 1, Direction: "downstream", Limit: 400}, 60)
	if got := names(nodes); got != "checkout,fraud,payment,postgresql" {
		t.Errorf("downstream depth 1: %s", got)
	}
	if len(edges) != 3 {
		t.Errorf("downstream edges: %+v", edges)
	}
	nodes, _, _ = buildGraph(rows, graphQuery{Service: "checkout", Depth: 2, Direction: "upstream", Limit: 400}, 60)
	if got := names(nodes); got != "checkout,frontend,user" {
		t.Errorf("upstream depth 2: %s", got)
	}
	m := byName(nodes)
	if m["user"].Hop != 2 || m["frontend"].Hop != 1 || m["checkout"].Hop != 0 {
		t.Errorf("hops: %+v", nodes)
	}
	nodes, edges, _ = buildGraph(rows, graphQuery{Service: "checkout", Depth: 1, Direction: "both", Limit: 400}, 60)
	if got := names(nodes); got != "checkout,fraud,frontend,payment,postgresql" {
		t.Errorf("both depth 1: %s", got)
	}
	for _, e := range edges {
		if e.Target == "catalog" {
			t.Errorf("sibling edge must not appear: %+v", e)
		}
	}
	nodes, edges, _ = buildGraph(rows, graphQuery{Service: "nope", Depth: 2, Direction: "both", Limit: 400}, 60)
	if len(nodes) != 0 || len(edges) != 0 {
		t.Errorf("unknown focus must give an empty graph: %v %v", nodes, edges)
	}
}

func TestBuildGraphHandlesCycles(t *testing.T) {
	rows := []graphEdgeRow{
		{Source: "a", Target: "b", Type: graphConnRPC, Calls: 1},
		{Source: "b", Target: "a", Type: graphConnRPC, Calls: 1},
		{Source: "a", Target: "a", Type: graphConnRPC, Calls: 1},
	}
	nodes, edges, _ := buildGraph(rows, graphQuery{Service: "a", Depth: 5, Direction: "both", Limit: 10}, 60)
	if len(nodes) != 2 || len(edges) != 3 {
		t.Fatalf("cycle: %v %v", nodes, edges)
	}
}

func TestBuildGraphTruncatesToBusiestNodes(t *testing.T) {
	nodes, edges, stats := buildGraph(sampleGraph(), graphQuery{Limit: 3, Depth: 2, Direction: "both"}, 60)
	if !stats.Truncated || len(nodes) != 3 {
		t.Fatalf("truncation: %+v", stats)
	}
	kept := byName(nodes)
	for _, e := range edges {
		if _, ok := kept[e.Source]; !ok {
			t.Errorf("edge to a dropped node: %+v", e)
		}
		if _, ok := kept[e.Target]; !ok {
			t.Errorf("edge to a dropped node: %+v", e)
		}
	}
	// The focus is never the node that gets dropped.
	nodes, _, _ = buildGraph(sampleGraph(), graphQuery{Service: "fraud", Limit: 1, Depth: 2, Direction: "both"}, 60)
	if len(nodes) != 1 || nodes[0].Name != "fraud" {
		t.Errorf("focus dropped: %+v", nodes)
	}
}

func TestGraphHealthAndApdex(t *testing.T) {
	if graphHealth(0, 1, 0) != "unknown" || graphHealth(10, 0, 0.99) != "ok" || graphHealth(10, 0.02, 1) != "warn" ||
		graphHealth(10, 0.06, 1) != "error" || graphHealth(10, 0, 0.6) != "error" {
		t.Error("health thresholds must mirror healthOf in the portal")
	}
	if a := graphApdex(hist(100, 10)); a != 1 {
		t.Errorf("apdex fast = %v", a)
	}
	if a := graphApdex(hist(1000, 10)); a != 0.5 {
		t.Errorf("apdex tolerating = %v", a)
	}
	if graphApdex(nil) != 0 {
		t.Error("empty apdex")
	}
}

func TestGraphStepAndHistSQL(t *testing.T) {
	for rng, want := range map[time.Duration]int64{15 * time.Minute: 60, time.Hour: 60, 6 * time.Hour: 360, 24 * time.Hour: 1440, 7 * 24 * time.Hour: 10080} {
		if got := graphStep(rng); got != want {
			t.Errorf("step(%s) = %d, want %d", rng, got, want)
		}
	}
	sql := graphHistSumSQL("client_hist")
	if strings.Count(sql, "sum(client_hist[") != len(latencyBoundsMS)+1 || !strings.Contains(sql, "client_hist[12]") {
		t.Errorf("hist sql: %s", sql)
	}
}

func TestTraceDependenciesFallbackRows(t *testing.T) {
	be := fakeBackends(t)
	defer be.Close()
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil)), client: be.Client()}
	s.backendURL = func(component, tenant string) string { return be.URL }
	rows, err := s.traceDependencies(httptest.NewRequest(http.MethodGet, "/", nil).Context(), "abcdefgh", nil, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || rows[0].Source != "frontend" || rows[0].Calls != 10 || rows[0].Type != graphConnRPC {
		t.Fatalf("rows %+v", rows)
	}
	if rows[1].Target != "cart:redis" || rows[1].Type != graphConnDatabase {
		t.Errorf("VictoriaTraces database node must become a database edge: %+v", rows[1])
	}
	nodes, edges, _ := buildGraph(rows, graphQuery{Limit: 10, Depth: 2, Direction: "both"}, 3600)
	req := httptest.NewRequest(http.MethodGet, "/api/servicegraph?range=1h", nil)
	s.overlayRED(req, "abcdefgh", "1h", time.Hour, nodes)
	m := byName(nodes)
	if m["frontend"].RPS != 5 || m["cart"].RPS != 5 || m["cart:redis"].Kind != graphKindDatabase || len(edges) != 2 {
		t.Errorf("fallback graph with RED overlay: %+v", nodes)
	}
}

func TestServiceGraphEdgeValidation(t *testing.T) {
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	s.parseRangeFn = func(*http.Request, string) (string, error) { return "1h", nil }
	for _, q := range []string{"", "source=a", "target=b", "source=a&target=b&type=bogus", "source=" + strings.Repeat("a", 300) + "&target=b", "source=a&target=b&env=" + strings.Repeat("e", 65)} {
		rec := httptest.NewRecorder()
		s.serviceGraphEdge(rec, httptest.NewRequest(http.MethodGet, "/api/servicegraph/edge?"+q, nil), Session{TenantID: "abcdefgh"})
		if rec.Code != http.StatusBadRequest {
			t.Errorf("%q: code %d", q, rec.Code)
		}
	}
	for _, q := range []string{"depth=9", "direction=x", "limit=abc", "env=" + strings.Repeat("e", 65)} {
		rec := httptest.NewRecorder()
		s.serviceGraph(rec, httptest.NewRequest(http.MethodGet, "/api/servicegraph?"+q, nil), Session{TenantID: "abcdefgh"})
		if rec.Code != http.StatusBadRequest {
			t.Errorf("%q: code %d", q, rec.Code)
		}
	}
}
