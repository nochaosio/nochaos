package api

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

// fakeBackends serves the VictoriaTraces dependencies API and a minimal
// PromQL API, so the service map handler can be tested without a cluster.
func fakeBackends(t *testing.T) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/select/jaeger/api/dependencies"):
			_, _ = io.WriteString(w, `{"data":[{"parent":"frontend","child":"cart","callCount":10},{"parent":"cart","child":"cart:redis","callCount":7},{"parent":"","child":"x","callCount":1}]}`)
		case strings.HasSuffix(r.URL.Path, "/api/v1/query"):
			q := r.URL.Query().Get("query")
			val := "0"
			// Throughput (redq: delta calls summed over the window / seconds), not the error count.
			if strings.HasPrefix(q, "sum by (service_name) (sum_over_time(oop_red_calls_total") && !strings.Contains(q, "STATUS_CODE_ERROR") {
				val = "5"
			}
			_, _ = io.WriteString(w, `{"status":"success","data":{"result":[{"metric":{"service_name":"frontend"},"value":[0,"`+val+`"]},{"metric":{"service_name":"cart"},"value":[0,"`+val+`"]}]}}`)
		default:
			http.NotFound(w, r)
		}
	}))
}

func TestServiceMapMergesGraphAndHealth(t *testing.T) {
	be := fakeBackends(t)
	defer be.Close()
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil)), client: be.Client()}
	s.backendURL = func(component, tenant string) string { return be.URL }
	s.parseRangeFn = func(*http.Request, string) (string, error) { return "1h", nil }

	req := httptest.NewRequest(http.MethodGet, "/api/servicemap?range=1h", nil)
	rec := httptest.NewRecorder()
	s.serviceMap(rec, req, Session{TenantID: "abcdefgh"})
	if rec.Code != 200 {
		t.Fatalf("code %d: %s", rec.Code, rec.Body)
	}
	var body struct {
		Nodes []REDRow  `json:"nodes"`
		Edges []MapEdge `json:"edges"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if len(body.Edges) != 2 || body.Edges[0].From != "frontend" || body.Edges[0].Calls != 10 {
		t.Fatalf("edges = %+v (empty parent must be dropped, sorted by calls)", body.Edges)
	}
	names := map[string]REDRow{}
	for _, n := range body.Nodes {
		names[n.Service] = n
	}
	if names["frontend"].RPS != 5 || names["cart"].RPS != 5 {
		t.Errorf("health missing: %+v", body.Nodes)
	}
	if _, ok := names["cart:redis"]; !ok {
		t.Errorf("graph-only node (database) missing: %+v", body.Nodes)
	}
}
