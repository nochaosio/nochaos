package api

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/envs"
)

// Service graph over the edges the Flink trace-analytics job pairs from
// CLIENT/SERVER and PRODUCER/CONSUMER spans (service_graph_edges_minute,
// one row per edge and minute with client-side and server-side latency
// histograms). When a tenant has no stream rows in the range (the job is not
// deployed yet, or the tenant just started), the graph falls back to the
// dependencies VictoriaTraces computes, without per-edge latency.

const (
	graphDefaultLimit = 400  // nodes
	graphMaxLimit     = 1000 // nodes
	graphMaxEdgeRows  = 5000 // aggregated edges read from PostgreSQL
	graphMaxDepth     = 5
	graphNameMax      = 256
)

// Connection types written by the Flink job (graph.ConnectionType).
const (
	graphConnRPC       = "rpc"
	graphConnDatabase  = "database"
	graphConnMessaging = "messaging_system"
	graphConnVirtual   = "virtual_node"
	graphConnUser      = "user"
)

var graphConnectionTypes = map[string]bool{graphConnRPC: true, graphConnDatabase: true, graphConnMessaging: true, graphConnVirtual: true, graphConnUser: true}

// Node kinds.
const (
	graphKindService   = "service"
	graphKindDatabase  = "database"
	graphKindMessaging = "messaging"
	graphKindExternal  = "external"
	graphKindUser      = "user"
)

// graphEdgeRow is one edge aggregated over the range.
type graphEdgeRow struct {
	Source, Target, Type string
	Calls, Errors        int64
	ClientSum, ServerSum float64
	ClientHist           histogram
	ServerHist           histogram
}

type GraphNode struct {
	ID        string  `json:"id"`
	Name      string  `json:"name"`
	Kind      string  `json:"kind"`
	CallsIn   int64   `json:"calls_in"`
	ErrorsIn  int64   `json:"errors_in"`
	ErrorRate float64 `json:"error_rate"`
	RPS       float64 `json:"rps"`
	P50       float64 `json:"p50_ms"`
	P95       float64 `json:"p95_ms"`
	P99       float64 `json:"p99_ms"`
	Apdex     float64 `json:"apdex"`
	CallsOut  int64   `json:"calls_out"`
	ErrorsOut int64   `json:"errors_out"`
	InDegree  int     `json:"in_degree"`
	OutDegree int     `json:"out_degree"`
	Hop       int     `json:"hop"`
	Health    string  `json:"health"`
}

type GraphEdge struct {
	Source         string  `json:"source"`
	Target         string  `json:"target"`
	ConnectionType string  `json:"connection_type"`
	Calls          int64   `json:"calls"`
	Errors         int64   `json:"errors"`
	ErrorRate      float64 `json:"error_rate"`
	RPS            float64 `json:"rps"`
	ClientP50      float64 `json:"client_p50_ms"`
	ClientP95      float64 `json:"client_p95_ms"`
	ServerP50      float64 `json:"server_p50_ms"`
	ServerP95      float64 `json:"server_p95_ms"`
	ClientAvg      float64 `json:"client_avg_ms"`
	ServerAvg      float64 `json:"server_avg_ms"`
}

type GraphStats struct {
	Nodes     int   `json:"nodes"`
	Edges     int   `json:"edges"`
	Calls     int64 `json:"calls"`
	Errors    int64 `json:"errors"`
	Truncated bool  `json:"truncated"`
}

type GraphResponse struct {
	Source string      `json:"source"` // stream | traces
	Range  string      `json:"range"`
	Nodes  []GraphNode `json:"nodes"`
	Edges  []GraphEdge `json:"edges"`
	Stats  GraphStats  `json:"stats"`
	Note   string      `json:"note,omitempty"`
}

// graphQuery holds the validated focus and size options.
type graphQuery struct {
	Service   string
	Depth     int
	Direction string // both | upstream | downstream
	Limit     int
}

func parseGraphQuery(q url.Values) (graphQuery, error) {
	g := graphQuery{Service: strings.TrimSpace(q.Get("service")), Depth: 2, Direction: "both", Limit: graphDefaultLimit}
	if len(g.Service) > graphNameMax {
		return g, errors.New("service is too long")
	}
	if v := q.Get("depth"); v != "" {
		d, err := strconv.Atoi(v)
		if err != nil || d < 1 || d > graphMaxDepth {
			return g, fmt.Errorf("depth must be between 1 and %d", graphMaxDepth)
		}
		g.Depth = d
	}
	if v := q.Get("direction"); v != "" {
		if v != "both" && v != "upstream" && v != "downstream" {
			return g, errors.New("direction must be both, upstream or downstream")
		}
		g.Direction = v
	}
	if v := q.Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 {
			return g, errors.New("limit must be a positive integer")
		}
		g.Limit = min(n, graphMaxLimit)
	}
	return g, nil
}

// graphHistSumSQL merges a bigint[] histogram column across rows: the layout is
// fixed (latencyBoundsMS), so each bucket is a plain sum. Rows with a
// shorter array contribute NULL, which sum ignores.
func graphHistSumSQL(col string) string {
	parts := make([]string, len(latencyBoundsMS)+1)
	for i := range parts {
		parts[i] = fmt.Sprintf("coalesce(sum(%s[%d]), 0)::bigint", col, i+1)
	}
	return "ARRAY[" + strings.Join(parts, ", ") + "]"
}

var (
	graphEdgesSQL = `
		SELECT client, server, connection_type, sum(calls)::bigint, sum(errors)::bigint,
		       coalesce(sum(client_sum_ms), 0), coalesce(sum(server_sum_ms), 0), ` + graphHistSumSQL("client_hist") + `, ` + graphHistSumSQL("server_hist") + `
		FROM service_graph_edges_minute
		WHERE tenant_id = $1 AND minute >= $2 AND (coalesce(cardinality($3::text[]), 0) = 0 OR environment = ANY($3::text[]))
		GROUP BY client, server, connection_type
		ORDER BY sum(calls) DESC, client, server, connection_type
		LIMIT $4`
	graphSeriesSQL = `
		SELECT (extract(epoch FROM minute)::bigint / $7) * $7 AS b, sum(calls)::bigint, sum(errors)::bigint,
		       coalesce(sum(client_sum_ms), 0), coalesce(sum(server_sum_ms), 0), ` + graphHistSumSQL("client_hist") + `, ` + graphHistSumSQL("server_hist") + `
		FROM service_graph_edges_minute
		WHERE tenant_id = $1 AND minute >= $2 AND (coalesce(cardinality($3::text[]), 0) = 0 OR environment = ANY($3::text[]))
		  AND client = $4 AND server = $5 AND ($6 = '' OR connection_type = $6)
		GROUP BY b ORDER BY b`
)

// graphEdgeRows reads the edges of a tenant aggregated over the range.
// truncated reports that more edges exist than graphMaxEdgeRows.
func (s *Server) graphEdgeRows(ctx context.Context, tenant string, env []string, since time.Time) ([]graphEdgeRow, bool, error) {
	rows, err := s.store.DB.Query(ctx, graphEdgesSQL, tenant, since, sqlEnvs(env), graphMaxEdgeRows+1)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	out := []graphEdgeRow{}
	for rows.Next() {
		var e graphEdgeRow
		var ch, sh []int64
		if err := rows.Scan(&e.Source, &e.Target, &e.Type, &e.Calls, &e.Errors, &e.ClientSum, &e.ServerSum, &ch, &sh); err != nil {
			return nil, false, err
		}
		e.ClientHist = addHist(nil, ch)
		e.ServerHist = addHist(nil, sh)
		out = append(out, e)
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	if len(out) > graphMaxEdgeRows {
		return out[:graphMaxEdgeRows], true, nil
	}
	return out, false, nil
}

// graphNodeKinds classifies every node from the role it plays on the edges: a
// node that emitted spans (the source of a paired, database or virtual edge,
// the target of a paired or entry edge) is a service; otherwise it is what
// the edges pointing at it say (database, external peer) or the user.
func graphNodeKinds(rows []graphEdgeRow) map[string]string {
	rank := map[string]int{graphKindService: 5, graphKindDatabase: 4, graphKindMessaging: 3, graphKindExternal: 2, graphKindUser: 1}
	kinds := map[string]string{}
	set := func(n, k string) {
		if cur, ok := kinds[n]; !ok || rank[k] > rank[cur] {
			kinds[n] = k
		}
	}
	for _, e := range rows {
		switch e.Type {
		case graphConnUser:
			set(e.Source, graphKindUser)
			set(e.Target, graphKindService)
		case graphConnDatabase:
			set(e.Source, graphKindService)
			set(e.Target, graphKindDatabase)
		case graphConnVirtual:
			set(e.Source, graphKindService)
			set(e.Target, graphKindExternal)
		default: // rpc, messaging_system
			set(e.Source, graphKindService)
			set(e.Target, graphKindService)
		}
	}
	return kinds
}

// graphApdex scores a histogram with T = 500 ms like the RED views do; 0 when empty.
func graphApdex(h histogram) float64 {
	total := h.count()
	if total == 0 {
		return 0
	}
	sat, _ := h.atOrUnder(500)
	tol, _ := h.atOrUnder(2500)
	return (float64(sat) + float64(tol-sat)/2) / float64(total)
}

// graphHealth mirrors healthOf in the portal (components/ui.jsx).
func graphHealth(calls int64, errorRate, apdex float64) string {
	if calls == 0 {
		return "unknown"
	}
	if errorRate >= 0.05 || (apdex > 0 && apdex < 0.7) {
		return "error"
	}
	if errorRate >= 0.01 || (apdex > 0 && apdex < 0.85) {
		return "warn"
	}
	return "ok"
}

func graphRatio(a, b int64) float64 {
	if b == 0 {
		return 0
	}
	return float64(a) / float64(b)
}

func graphAvg(sum float64, h histogram) float64 {
	if n := h.count(); n > 0 {
		return sum / float64(n)
	}
	return 0
}

// graphFocus returns the hop distance of every node reachable from service within
// depth hops in the direction asked, and whether an edge lies on such a path.
func graphFocus(rows []graphEdgeRow, service string, depth int, direction string) (map[string]int, func(graphEdgeRow) bool) {
	down, up := map[string][]string{}, map[string][]string{}
	for _, e := range rows {
		down[e.Source] = append(down[e.Source], e.Target)
		up[e.Target] = append(up[e.Target], e.Source)
	}
	bfs := func(adj map[string][]string) map[string]int {
		hop := map[string]int{service: 0}
		frontier := []string{service}
		for d := 1; d <= depth && len(frontier) > 0; d++ {
			var next []string
			for _, n := range frontier {
				for _, m := range adj[n] {
					if _, seen := hop[m]; !seen {
						hop[m] = d
						next = append(next, m)
					}
				}
			}
			frontier = next
		}
		return hop
	}
	var dn, un map[string]int
	if direction != "upstream" {
		dn = bfs(down)
	}
	if direction != "downstream" {
		un = bfs(up)
	}
	hops := map[string]int{}
	for _, m := range []map[string]int{dn, un} {
		for n, h := range m {
			if cur, ok := hops[n]; !ok || h < cur {
				hops[n] = h
			}
		}
	}
	in := func(m map[string]int, n string) bool { _, ok := m[n]; return ok }
	// An edge is on a path when its near end was expanded by the search
	// (hop < depth), which also puts its far end in the set.
	keep := func(e graphEdgeRow) bool {
		return (dn != nil && in(dn, e.Source) && dn[e.Source] < depth) ||
			(un != nil && in(un, e.Target) && un[e.Target] < depth)
	}
	return hops, keep
}

// buildGraph turns aggregated edges into the response: node statistics from
// every edge of the range (a node's numbers do not depend on the focus), the
// focus and depth filter, then the node limit (busiest nodes first).
func buildGraph(rows []graphEdgeRow, q graphQuery, rangeSec float64) ([]GraphNode, []GraphEdge, GraphStats) {
	if rangeSec <= 0 {
		rangeSec = 1
	}
	kinds := graphNodeKinds(rows)
	type acc struct {
		node       GraphNode
		serverHist histogram
		clientHist histogram
	}
	accs := map[string]*acc{}
	get := func(n string) *acc {
		a, ok := accs[n]
		if !ok {
			a = &acc{node: GraphNode{ID: n, Name: n, Kind: kinds[n]}}
			accs[n] = a
		}
		return a
	}
	for _, e := range rows {
		src, dst := get(e.Source), get(e.Target)
		src.node.CallsOut += e.Calls
		src.node.ErrorsOut += e.Errors
		dst.node.CallsIn += e.Calls
		dst.node.ErrorsIn += e.Errors
		dst.serverHist = addHist(dst.serverHist, e.ServerHist)
		dst.clientHist = addHist(dst.clientHist, e.ClientHist)
	}

	selected := rows
	hops := map[string]int{}
	if q.Service != "" {
		var keep func(graphEdgeRow) bool
		hops, keep = graphFocus(rows, q.Service, q.Depth, q.Direction)
		selected = nil
		for _, e := range rows {
			if keep(e) {
				selected = append(selected, e)
			}
		}
		if _, ok := accs[q.Service]; !ok {
			hops = map[string]int{}
		}
	}

	// Nodes on the selected edges (plus the focus itself), busiest first.
	names := map[string]bool{}
	for _, e := range selected {
		names[e.Source], names[e.Target] = true, true
	}
	if _, ok := accs[q.Service]; ok {
		names[q.Service] = true
	}
	order := make([]string, 0, len(names))
	for n := range names {
		order = append(order, n)
	}
	traffic := func(n string) int64 { return accs[n].node.CallsIn + accs[n].node.CallsOut }
	sort.Slice(order, func(i, j int) bool {
		if (order[i] == q.Service) != (order[j] == q.Service) {
			return order[i] == q.Service
		}
		if ti, tj := traffic(order[i]), traffic(order[j]); ti != tj {
			return ti > tj
		}
		return order[i] < order[j]
	})
	stats := GraphStats{}
	limit := q.Limit
	if limit <= 0 {
		limit = graphDefaultLimit
	}
	if len(order) > limit {
		order = order[:limit]
		stats.Truncated = true
	}
	kept := map[string]bool{}
	for _, n := range order {
		kept[n] = true
	}

	edges := []GraphEdge{}
	for _, e := range selected {
		if !kept[e.Source] || !kept[e.Target] {
			continue
		}
		edges = append(edges, GraphEdge{
			Source: e.Source, Target: e.Target, ConnectionType: e.Type,
			Calls: e.Calls, Errors: e.Errors, ErrorRate: graphRatio(e.Errors, e.Calls), RPS: float64(e.Calls) / rangeSec,
			ClientP50: e.ClientHist.quantile(0.5), ClientP95: e.ClientHist.quantile(0.95),
			ServerP50: e.ServerHist.quantile(0.5), ServerP95: e.ServerHist.quantile(0.95),
			ClientAvg: graphAvg(e.ClientSum, e.ClientHist), ServerAvg: graphAvg(e.ServerSum, e.ServerHist),
		})
		accs[e.Source].node.OutDegree++
		accs[e.Target].node.InDegree++
	}
	sort.SliceStable(edges, func(i, j int) bool { return edges[i].Calls > edges[j].Calls })

	nodes := make([]GraphNode, 0, len(order))
	for _, n := range order {
		a := accs[n]
		nd := a.node
		// Latency of a node is what it answers in (server side); databases and
		// external peers report none, so the callers' view is used instead.
		h := a.serverHist
		if h.count() == 0 {
			h = a.clientHist
		}
		nd.ErrorRate = graphRatio(nd.ErrorsIn, nd.CallsIn)
		nd.RPS = float64(nd.CallsIn) / rangeSec
		nd.P50, nd.P95, nd.P99 = h.quantile(0.5), h.quantile(0.95), h.quantile(0.99)
		nd.Apdex = graphApdex(h)
		if hop, ok := hops[n]; ok {
			nd.Hop = hop
		}
		if nd.Kind == graphKindUser {
			nd.Health = "unknown"
		} else {
			nd.Health = graphHealth(nd.CallsIn, nd.ErrorRate, nd.Apdex)
		}
		nodes = append(nodes, nd)
	}
	sort.SliceStable(nodes, func(i, j int) bool {
		if nodes[i].Hop != nodes[j].Hop {
			return nodes[i].Hop < nodes[j].Hop
		}
		return nodes[i].Name < nodes[j].Name
	})
	stats.Nodes, stats.Edges = len(nodes), len(edges)
	stats.Calls, stats.Errors = graphServiceTotals(nodes)
	return nodes, edges, stats
}

// graphServiceTotals is the traffic the services on the map answered: calls
// into service nodes (their server and consumer side), like the Overview
// counts server and consumer spans. Calls to databases and external peers
// are client spans of a service already counted, so adding every edge
// counted one request several times (57 req/s on the map against 22 on
// the Overview in the QA campaign).
func graphServiceTotals(nodes []GraphNode) (calls, errs int64) {
	for _, n := range nodes {
		if n.Kind == graphKindService {
			calls += n.CallsIn
			errs += n.ErrorsIn
		}
	}
	return calls, errs
}

// envServices lists the services that sent spans of any kind in the
// environments of env (not empty) over the range, from the RED metrics
// (spanmetrics keeps deployment.environment.name as a label).
func (s *Server) envServices(ctx context.Context, tenant string, env []string, rng time.Duration) (map[string]bool, error) {
	q := fmt.Sprintf(`sum by (%s) (sum_over_time(oop_red_calls_total{%s}[%ds]))`, lService, envs.PromMatcher(lEnv, env), int64(rng.Seconds()))
	res, err := s.query(ctx, tenant, q, time.Now(), rng, 0)
	if err != nil {
		return nil, err
	}
	out := map[string]bool{}
	for _, smp := range res {
		if name := smp.Metric[lService]; name != "" && sampleValue(smp.Value) > 0 {
			out[name] = true
		}
	}
	return out, nil
}

// depsInEnv keeps the VictoriaTraces dependencies of the selected environments. The
// dependencies carry no environment, so an edge is kept when its caller
// sent spans in that environment and its callee did too, or is the
// caller's own database node ("<caller>:<db system>"). An edge between two
// services that run in several environments keeps the calls of all of them.
func depsInEnv(rows []graphEdgeRow, services map[string]bool) []graphEdgeRow {
	out := []graphEdgeRow{}
	for _, e := range rows {
		if !services[e.Source] {
			continue
		}
		if services[e.Target] || (e.Type == graphConnDatabase && strings.HasPrefix(e.Target, e.Source+":")) {
			out = append(out, e)
		}
	}
	return out
}

// traceDependencies reads the dependencies VictoriaTraces computes in the
// background (the same source as /api/servicemap) as graph rows without
// latency. VictoriaTraces names database nodes "<caller>:<db system>".
// With env set, only the edges of those environments are kept (depsInEnv).
func (s *Server) traceDependencies(ctx context.Context, tenant string, env []string, rng time.Duration) ([]graphEdgeRow, error) {
	var deps struct {
		Data []struct {
			Parent    string `json:"parent"`
			Child     string `json:"child"`
			CallCount int64  `json:"callCount"`
		} `json:"data"`
	}
	q := url.Values{
		"endTs":    {strconv.FormatInt(time.Now().UnixMilli(), 10)},
		"lookback": {strconv.FormatInt(rng.Milliseconds(), 10)},
	}
	if err := s.jaeger(ctx, tenant, "/dependencies", q, &deps); err != nil {
		return nil, err
	}
	parents := map[string]bool{}
	for _, d := range deps.Data {
		parents[d.Parent] = true
	}
	out := []graphEdgeRow{}
	for _, d := range deps.Data {
		if d.Parent == "" || d.Child == "" || d.CallCount < 0 || len(out) >= graphMaxEdgeRows {
			continue
		}
		typ := graphConnRPC
		if strings.HasPrefix(d.Child, d.Parent+":") && !parents[d.Child] {
			typ = graphConnDatabase
		}
		out = append(out, graphEdgeRow{Source: d.Parent, Target: d.Child, Type: typ, Calls: d.CallCount})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Calls > out[j].Calls })
	if len(env) > 0 {
		services, err := s.envServices(ctx, tenant, env, rng)
		if err != nil {
			return nil, err
		}
		out = depsInEnv(out, services)
	}
	return out, nil
}

// overlayRED fills service nodes of the graph with the RED metrics
// of their server spans (best effort: the graph is still useful without).
// Calls and errors in become the server-side counts too, so the graph totals
// match the Overview and carry an error count the dependencies lack. The
// env parameter was validated by the handler.
func (s *Server) overlayRED(r *http.Request, tenant, window string, rng time.Duration, nodes []GraphNode) {
	sel := withEnv(serverSel, envs.MustParse(r.URL.Query().Get("env")))
	res, err := s.runAll(r.Context(), tenant, redQueries(lService, sel, rng), time.Now(), rng, 0)
	if err != nil {
		return
	}
	red := map[string]REDRow{}
	for _, row := range mergeRows(res, func(m map[string]string) string { return m[lService] },
		func(m map[string]string) REDRow { return REDRow{Service: m[lService]} }) {
		red[row.Service] = row
	}
	for i := range nodes {
		row, ok := red[nodes[i].Name]
		if !ok || nodes[i].Kind != graphKindService {
			continue
		}
		n := &nodes[i]
		n.RPS, n.ErrorRate, n.P50, n.P95, n.P99, n.Apdex = row.RPS, row.ErrorRate, row.P50, row.P95, row.P99, row.Apdex
		n.CallsIn = int64(math.Round(row.RPS * rng.Seconds()))
		n.ErrorsIn = int64(math.Round(row.RPS * row.ErrorRate * rng.Seconds()))
		if row.RPS > 0 {
			n.Health = graphHealth(1, row.ErrorRate, row.Apdex)
		}
	}
}

// graphSource says where graphRows found the edges.
type graphSource struct {
	Source    string // "stream" or "traces"
	Note      string
	Truncated bool
}

// graphRows reads the edges of the range: the stream job's exact graph, or
// the VictoriaTraces dependencies when the stream has nothing for the
// account in the range (no stream analytics, D23). The service map page and
// the MCP tool get_service_map read the same edges through it.
func (s *Server) graphRows(ctx context.Context, tenant string, env []string, rng time.Duration) ([]graphEdgeRow, graphSource, error) {
	src := graphSource{Source: "stream"}
	if s.store != nil { // no database (unit tests): the trace fallback only
		since := time.Now().Add(-rng)
		rows, truncated, err := s.graphEdgeRows(ctx, tenant, env, since)
		if err != nil {
			return nil, graphSource{}, err
		}
		src.Truncated = truncated
		if len(rows) > 0 {
			return rows, src, nil
		}
		// Nothing from the stream job for this filter: is there anything at all?
		var exists bool
		if err := s.store.DB.QueryRow(ctx,
			`SELECT EXISTS (SELECT 1 FROM service_graph_edges_minute WHERE tenant_id = $1 AND minute >= $2)`,
			tenant, since).Scan(&exists); err != nil {
			return nil, graphSource{}, err
		}
		if exists {
			return rows, src, nil
		}
	}
	src.Source = "traces"
	rows, err := s.traceDependencies(ctx, tenant, env, rng)
	if err != nil {
		s.log.Warn("service graph fallback", "err", err)
		return nil, graphSource{Source: "traces", Note: "trace dependencies are unavailable right now"}, nil
	}
	return rows, src, nil
}

func (s *Server) serviceGraph(w http.ResponseWriter, r *http.Request, sess Session) {
	window, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	q, err := parseGraphQuery(r.URL.Query())
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	env, ok := queryEnvs(w, r)
	if !ok {
		return
	}
	rows, src, err := s.graphRows(r.Context(), sess.TenantID, env, rng)
	if err != nil {
		s.internalError(w, err)
		return
	}
	resp := GraphResponse{Source: src.Source, Range: window, Note: src.Note}
	truncated := src.Truncated
	resp.Nodes, resp.Edges, resp.Stats = buildGraph(rows, q, rng.Seconds())
	resp.Stats.Truncated = resp.Stats.Truncated || truncated
	// Service nodes show what they answer (RED of their server spans), like
	// the Services page and the Overview, whatever the source. Edges keep
	// the callers' view: a 404 a caller receives is a failed call on the
	// edge, not an error of the service that answered it.
	if len(resp.Nodes) > 0 {
		s.overlayRED(r, sess.TenantID, window, rng, resp.Nodes)
		resp.Stats.Calls, resp.Stats.Errors = graphServiceTotals(resp.Nodes)
	}
	writeJSON(w, http.StatusOK, resp)
}

// GraphPoint is one bucket of the edge time series.
type GraphPoint struct {
	T         int64   `json:"t"` // epoch seconds
	Calls     int64   `json:"calls"`
	Errors    int64   `json:"errors"`
	RPS       float64 `json:"rps"`
	ErrorRate float64 `json:"error_rate"`
	ClientP95 float64 `json:"client_p95_ms"`
	ServerP95 float64 `json:"server_p95_ms"`
	ClientAvg float64 `json:"client_avg_ms"`
	ServerAvg float64 `json:"server_avg_ms"`
}

type GraphEdgeTotals struct {
	Calls     int64   `json:"calls"`
	Errors    int64   `json:"errors"`
	ErrorRate float64 `json:"error_rate"`
	RPS       float64 `json:"rps"`
	ClientP50 float64 `json:"client_p50_ms"`
	ClientP95 float64 `json:"client_p95_ms"`
	ClientP99 float64 `json:"client_p99_ms"`
	ServerP50 float64 `json:"server_p50_ms"`
	ServerP95 float64 `json:"server_p95_ms"`
	ServerP99 float64 `json:"server_p99_ms"`
	ClientAvg float64 `json:"client_avg_ms"`
	ServerAvg float64 `json:"server_avg_ms"`
}

// graphStep spreads the range over about 60 points, in whole minutes.
func graphStep(rng time.Duration) int64 {
	step := int64(rng.Seconds()) / 60
	step = (step + 59) / 60 * 60
	if step < 60 {
		step = 60
	}
	return step
}

func (s *Server) serviceGraphEdge(w http.ResponseWriter, r *http.Request, sess Session) {
	window, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	qv := r.URL.Query()
	source, target, typ := qv.Get("source"), qv.Get("target"), qv.Get("type")
	switch {
	case source == "" || target == "":
		writeError(w, http.StatusBadRequest, "source and target are required")
		return
	case len(source) > graphNameMax || len(target) > graphNameMax:
		writeError(w, http.StatusBadRequest, "source or target is too long")
		return
	case typ != "" && !graphConnectionTypes[typ]:
		writeError(w, http.StatusBadRequest, "type must be one of rpc, database, messaging_system, virtual_node, user")
		return
	}
	env, ok := queryEnvs(w, r)
	if !ok {
		return
	}
	step := graphStep(rng)
	rows, err := s.store.DB.Query(r.Context(), graphSeriesSQL, sess.TenantID, time.Now().Add(-rng), sqlEnvs(env), source, target, typ, step)
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer rows.Close()
	points := []GraphPoint{}
	var total graphEdgeRow
	for rows.Next() {
		var p GraphPoint
		var cs, ss float64
		var ch, sh []int64
		if err := rows.Scan(&p.T, &p.Calls, &p.Errors, &cs, &ss, &ch, &sh); err != nil {
			s.internalError(w, err)
			return
		}
		chh, shh := addHist(nil, ch), addHist(nil, sh)
		p.RPS = float64(p.Calls) / float64(step)
		p.ErrorRate = graphRatio(p.Errors, p.Calls)
		p.ClientP95, p.ServerP95 = chh.quantile(0.95), shh.quantile(0.95)
		p.ClientAvg, p.ServerAvg = graphAvg(cs, chh), graphAvg(ss, shh)
		points = append(points, p)
		total.Calls += p.Calls
		total.Errors += p.Errors
		total.ClientSum += cs
		total.ServerSum += ss
		total.ClientHist = addHist(total.ClientHist, chh)
		total.ServerHist = addHist(total.ServerHist, shh)
	}
	if err := rows.Err(); err != nil {
		s.internalError(w, err)
		return
	}
	if len(points) == 0 {
		// Unknown edge, or one of another tenant: indistinguishable on purpose.
		writeError(w, http.StatusNotFound, "no calls on this edge in the range")
		return
	}
	h := func(x histogram, q float64) float64 { return x.quantile(q) }
	writeJSON(w, http.StatusOK, map[string]any{
		"source": source, "target": target, "connection_type": typ, "range": window, "step": step,
		"points": points,
		"totals": GraphEdgeTotals{
			Calls: total.Calls, Errors: total.Errors, ErrorRate: graphRatio(total.Errors, total.Calls), RPS: float64(total.Calls) / rng.Seconds(),
			ClientP50: h(total.ClientHist, 0.5), ClientP95: h(total.ClientHist, 0.95), ClientP99: h(total.ClientHist, 0.99),
			ServerP50: h(total.ServerHist, 0.5), ServerP95: h(total.ServerHist, 0.95), ServerP99: h(total.ServerHist, 0.99),
			ClientAvg: graphAvg(total.ClientSum, total.ClientHist), ServerAvg: graphAvg(total.ServerSum, total.ServerHist),
		},
	})
}
