package api

import (
	"fmt"
	"net/http"
	"sort"
	"time"
)

// Service map (the MCP tool get_service_map): the same edges as the service
// map page (graphRows: the stream job's exact graph, or the VictoriaTraces
// service graph without stream analytics, docs/decisions.md D23 and D35);
// node health comes from the RED metrics in the tenant's VictoriaMetrics.

type MapEdge struct {
	From  string `json:"from"`
	To    string `json:"to"`
	Calls int64  `json:"calls"`
}

func (s *Server) serviceMap(w http.ResponseWriter, r *http.Request, sess Session) {
	window, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	envList, ok := queryEnvs(w, r)
	if !ok {
		return
	}
	// Edges of the selected environments only.
	rows, src, err := s.graphRows(r.Context(), sess.TenantID, envList, rng)
	if err != nil {
		s.internalError(w, err)
		return
	}
	edges := []MapEdge{}
	seen := map[string]bool{}
	for _, d := range rows {
		edges = append(edges, MapEdge{From: d.Source, To: d.Target, Calls: d.Calls})
		seen[d.Source], seen[d.Target] = true, true
	}
	sort.Slice(edges, func(i, j int) bool { return edges[i].Calls > edges[j].Calls })

	// Node health aggregated over environments (or the selected ones).
	sel := withEnv(serverSel, envList)
	res, err := s.runAll(r.Context(), sess.TenantID, redQueries(lService, sel, rng), time.Now(), rng, 0)
	if err != nil {
		s.backendError(w, "metrics", err)
		return
	}
	nodes := mergeRows(res, func(m map[string]string) string { return m[lService] },
		func(m map[string]string) REDRow { return REDRow{Service: m[lService]} })
	for _, n := range nodes {
		seen[n.Service] = false // has metrics
	}
	for svc, onlyInGraph := range seen {
		if onlyInGraph { // e.g. a database or a client-only service
			nodes = append(nodes, REDRow{Service: svc})
		}
	}
	note := fmt.Sprintf("edges cover the last %s", window)
	if src.Note != "" {
		note = src.Note
	}
	writeJSON(w, http.StatusOK, map[string]any{"range": window, "source": src.Source, "nodes": nodes, "edges": edges, "note": note})
}
