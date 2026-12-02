package api

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

func TestSplitComparison(t *testing.T) {
	cmp, rest := splitComparison([]string{"compared with concurrent", "p95 latency +45% (100.0 ms -> 145.0 ms)"})
	if cmp != "concurrent" || !reflect.DeepEqual(rest, []string{"p95 latency +45% (100.0 ms -> 145.0 ms)"}) {
		t.Fatalf("got %q %v", cmp, rest)
	}
	cmp, rest = splitComparison([]string{"too few requests (new 3, previous 0; need 50 each)"})
	if cmp != "none" || len(rest) != 1 {
		t.Fatalf("got %q %v", cmp, rest)
	}
	cmp, rest = splitComparison(nil)
	if cmp != "none" || rest == nil || len(rest) != 0 {
		t.Fatalf("nil reasons must become an empty list: %q %v", cmp, rest)
	}
}

func TestSortDeploymentOps(t *testing.T) {
	ops := []DeploymentOperation{
		{Operation: "GET /b", Verdict: "neutral", Candidate: DeploymentSide{Count: 900}},
		{Operation: "GET /c", Verdict: "inconclusive"},
		{Operation: "GET /a", Verdict: "regression", Candidate: DeploymentSide{Count: 10}},
		{Operation: "GET /z", Verdict: "regression", Candidate: DeploymentSide{Count: 500}},
		{Operation: "GET /d", Verdict: "improvement"},
		{Operation: "GET /e", Verdict: "pending"},
	}
	sortDeploymentOps(ops)
	var got []string
	for _, o := range ops {
		got = append(got, o.Operation)
	}
	want := []string{"GET /z", "GET /a", "GET /d", "GET /c", "GET /e", "GET /b"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("order %v, want %v", got, want)
	}
}

func TestApplySummary(t *testing.T) {
	var d Deployment
	s := d.applySummary([]byte(`{"candidate":{"count":1200,"errors":12,"error_rate":0.01,"p50_ms":37.5,"p95_ms":120,"hist":[1,2]},
		"baseline":{"count":600},"operations":3,"verdicts":{"regression":1,"neutral":1,"inconclusive":1},
		"checkpoint_min":15,"final":false,"ops_overflow":4,"timeline":[{"t":60,"new_count":5,"prev_count":15}]}`))
	if d.Candidate.Count != 1200 || d.Candidate.P95MS != 120 || d.Baseline.Count != 600 {
		t.Fatalf("sides %+v", d)
	}
	if d.Regressions != 1 || d.Inconclusive != 1 || d.Improvements != 0 || d.Operations != 3 || d.CheckpointMin != 15 || d.OpsOverflow != 4 {
		t.Fatalf("kpis %+v", d)
	}
	if len(s.Timeline) != 1 || s.Timeline[0].NewCount != 5 || s.Timeline[0].PrevCount != 15 {
		t.Fatalf("timeline %+v", s.Timeline)
	}
	var bad Deployment
	bad.applySummary([]byte(`not json`))
	if bad.Regressions != 0 || bad.Candidate.Count != 0 {
		t.Fatal("a malformed summary must leave zeros")
	}
}

func testDeployServer() *Server {
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	s.parseRangeFn = func(*http.Request, string) (string, error) { return "1h", nil }
	return s
}

func TestDeploymentsListValidatesFilters(t *testing.T) {
	s := testDeployServer()
	long := make([]byte, 300)
	for i := range long {
		long[i] = 'a'
	}
	for _, q := range []string{"verdict=bad", "status=done", "service=" + string(long), "env=" + string(long)} {
		req := httptest.NewRequest(http.MethodGet, "/api/deployments?"+q, nil)
		rec := httptest.NewRecorder()
		s.deploymentsList(rec, req, Session{TenantID: "abcdefgh"})
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("%s: code %d", q[:min(len(q), 20)], rec.Code)
		}
	}
}

func TestDeploymentGetRejectsMalformedIDs(t *testing.T) {
	s := testDeployServer()
	for _, id := range []string{"x", "ABCDEF0123456789", "0123456789abcdef0", "'; drop table--"} {
		req := httptest.NewRequest(http.MethodGet, "/api/deployments/x", nil)
		req.SetPathValue("id", id)
		rec := httptest.NewRecorder()
		s.deploymentGet(rec, req, Session{TenantID: "abcdefgh"})
		if rec.Code != http.StatusNotFound {
			t.Fatalf("%q: code %d", id, rec.Code)
		}
	}
}
