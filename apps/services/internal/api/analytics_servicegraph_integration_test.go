//go:build integration

package api

import (
	"context"
	"testing"
	"time"
)

// edgeUpsertSQL mirrors EdgeSink.UPSERT in apps/flink-jobs (graph module),
// so the statement the job runs is checked against the real schema.
const edgeUpsertSQL = `
	INSERT INTO service_graph_edges_minute (tenant_id, environment, client, server, connection_type, minute,
	    calls, errors, client_sum_ms, server_sum_ms, client_hist, server_hist)
	VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
	ON CONFLICT (tenant_id, environment, client, server, connection_type, minute) DO UPDATE SET
	    calls = EXCLUDED.calls, errors = EXCLUDED.errors,
	    client_sum_ms = EXCLUDED.client_sum_ms, server_sum_ms = EXCLUDED.server_sum_ms,
	    client_hist = EXCLUDED.client_hist, server_hist = EXCLUDED.server_hist
	WHERE service_graph_edges_minute.calls <= EXCLUDED.calls`

func TestServiceGraphFromStreamIsTenantScoped(t *testing.T) {
	_, ts, st, _ := setupIntegration(t)
	ctx := context.Background()
	c, tenant := signupClient(t, ts.URL)
	other := uniq()
	minute := time.Now().Truncate(time.Minute).Add(-2 * time.Minute)
	h := func(i int, n int64) []int64 { x := make([]int64, 12); x[i] = n; return x }
	ins := func(tn, env, client, server, typ string, at time.Time, calls, errs int64, ch, sh []int64) {
		t.Helper()
		if _, err := st.DB.Exec(ctx, edgeUpsertSQL, tn, env, client, server, typ, at, calls, errs, float64(calls)*100, float64(calls)*50, ch, sh); err != nil {
			t.Fatal(err)
		}
	}
	ins(tenant, "production", "user", "frontend", "user", minute, 100, 1, h(0, 0), h(4, 100))
	ins(tenant, "production", "frontend", "checkout", "rpc", minute, 60, 6, h(5, 60), h(4, 60))
	ins(tenant, "production", "frontend", "checkout", "rpc", minute.Add(-time.Minute), 40, 0, h(5, 40), h(4, 40))
	ins(tenant, "production", "checkout", "postgresql", "database", minute, 80, 0, h(1, 80), h(0, 0))
	ins(tenant, "staging", "frontend", "checkout", "rpc", minute, 5, 5, h(5, 5), h(4, 5))
	ins(other, "production", "frontend", "secret-service", "rpc", minute, 1000, 0, h(5, 1000), h(4, 1000))
	// A stale replay with fewer calls must not move the row backwards.
	ins(tenant, "production", "frontend", "checkout", "rpc", minute, 10, 0, h(5, 10), h(4, 10))

	var g GraphResponse
	if code := c.do("GET", "/api/servicegraph?range=1h&env=production", nil, &g); code != 200 {
		t.Fatalf("servicegraph: %d", code)
	}
	if g.Source != "stream" || g.Stats.Nodes != 4 || g.Stats.Edges != 3 {
		t.Fatalf("graph: %+v", g)
	}
	for _, n := range g.Nodes {
		if n.Name == "secret-service" {
			t.Fatal("another tenant's node leaked")
		}
	}
	var fc GraphEdge
	for _, e := range g.Edges {
		if e.Source == "frontend" && e.Target == "checkout" {
			fc = e
		}
	}
	if fc.Calls != 100 || fc.Errors != 6 || fc.ClientP95 <= fc.ServerP95 || fc.ClientAvg != 100 || fc.ServerAvg != 50 {
		t.Errorf("frontend->checkout over the range: %+v", fc)
	}
	if code := c.do("GET", "/api/servicegraph?range=1h", nil, &g); code != 200 || g.Stats.Calls != 100+105 { // calls answered by services; the database edge is a client span
		t.Errorf("all environments: %d %+v", code, g.Stats)
	}
	if code := c.do("GET", "/api/servicegraph?range=1h&service=checkout&direction=downstream&depth=1", nil, &g); code != 200 || g.Stats.Edges != 1 || g.Edges[0].Target != "postgresql" {
		t.Errorf("focus: %d %+v", code, g.Edges)
	}

	var edge struct {
		Points []GraphPoint    `json:"points"`
		Totals GraphEdgeTotals `json:"totals"`
		Step   int64           `json:"step"`
	}
	if code := c.do("GET", "/api/servicegraph/edge?range=1h&env=production&source=frontend&target=checkout&type=rpc", nil, &edge); code != 200 {
		t.Fatalf("edge: %d", code)
	}
	if len(edge.Points) != 2 || edge.Totals.Calls != 100 || edge.Totals.Errors != 6 || edge.Step != 60 || edge.Totals.ServerP95 <= 0 {
		t.Errorf("edge series: %+v", edge)
	}
	if code := c.do("GET", "/api/servicegraph/edge?range=1h&source=frontend&target=secret-service", nil, nil); code != 404 {
		t.Errorf("another tenant's edge must be 404, got %d", code)
	}
}

func TestServiceGraphFallsBackToTraces(t *testing.T) {
	srv, ts, _, _ := setupIntegration(t)
	be := fakeBackends(t)
	defer be.Close()
	srv.client = be.Client()
	srv.backendURL = func(component, tenant string) string { return be.URL }
	c, _ := signupClient(t, ts.URL)
	var g GraphResponse
	if code := c.do("GET", "/api/servicegraph?range=1h", nil, &g); code != 200 {
		t.Fatalf("servicegraph: %d", code)
	}
	if g.Source != "traces" || g.Stats.Edges != 2 {
		t.Fatalf("fallback: %+v", g)
	}
}

// /api/servicemap (the MCP tool get_service_map) reads the same edges as the
// service map page: the stream's exact graph, which keeps spans that arrive
// late; the VictoriaTraces task only looks back one minute.
func TestServiceMapReadsTheStreamGraph(t *testing.T) {
	srv, ts, st, _ := setupIntegration(t)
	be := fakeBackends(t)
	defer be.Close()
	srv.client = be.Client()
	srv.backendURL = func(component, tenant string) string { return be.URL }
	ctx := context.Background()
	c, tenant := signupClient(t, ts.URL)
	minute := time.Now().Truncate(time.Minute).Add(-4 * time.Minute)
	h := func(i int, n int64) []int64 { x := make([]int64, 12); x[i] = n; return x }
	if _, err := st.DB.Exec(ctx, edgeUpsertSQL, tenant, "production", "late-web", "late-api", "rpc", minute, int64(50), int64(8), 1500.0, 1000.0, h(5, 50), h(4, 50)); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(ctx, edgeUpsertSQL, tenant, "staging", "stg-web", "stg-api", "rpc", minute, int64(5), int64(0), 50.0, 25.0, h(5, 5), h(4, 5)); err != nil {
		t.Fatal(err)
	}
	var m struct {
		Source string    `json:"source"`
		Edges  []MapEdge `json:"edges"`
	}
	if code := c.do("GET", "/api/servicemap?range=1h&env=production", nil, &m); code != 200 {
		t.Fatalf("servicemap: %d", code)
	}
	if m.Source != "stream" || len(m.Edges) != 1 || m.Edges[0].From != "late-web" || m.Edges[0].To != "late-api" || m.Edges[0].Calls != 50 {
		t.Fatalf("servicemap edges: %+v", m)
	}
	if code := c.do("GET", "/api/servicemap?range=1h", nil, &m); code != 200 || len(m.Edges) != 2 {
		t.Fatalf("servicemap of every environment: %d %+v", code, m)
	}
}
