//go:build integration

package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestDeploymentsIntegration(t *testing.T) {
	srv, _, st, _ := setupIntegration(t)
	srv.parseRangeFn = func(*http.Request, string) (string, error) { return "24h", nil }
	ctx := context.Background()
	tenant, other := uniq(), uniq()
	now := time.Now().UTC().Truncate(time.Second)
	summary := `{"candidate":{"count":1200,"errors":3,"error_rate":0.0025,"p50_ms":37.5,"p95_ms":180,"hist":[0,0,0,1200,0,0,0,0,0,0,0,0]},
		"baseline":{"count":600,"errors":1,"error_rate":0.0016,"p50_ms":37.5,"p95_ms":48},"concurrent":{"count":0},
		"operations":2,"verdicts":{"regression":1,"neutral":1},"checkpoint_min":30,"final":true,"ops_overflow":0,
		"timeline":[{"t":100,"new_count":0,"prev_count":40},{"t":160,"new_count":40,"prev_count":0}]}`
	ins := func(tn, id, svc, env, verdict, status string, started time.Time) {
		t.Helper()
		_, err := st.DB.Exec(ctx, `INSERT INTO deployments (tenant_id, id, environment, service, version, previous_version, started_at, last_seen,
			status, verdict, verdict_at, comparison, new_share, summary) VALUES ($1,$2,$3,$4,'1.5.0','1.4.2',$5,$5,$6,$7,$8,'baseline',1,$9::jsonb)`,
			tn, id, env, svc, started, status, verdict, started.Add(30*time.Minute), summary)
		if err != nil {
			t.Fatal(err)
		}
	}
	ins(tenant, "00000000000000a1", "checkout", "production", "regression", "completed", now.Add(-2*time.Hour))
	ins(tenant, "00000000000000a2", "cart", "staging", "neutral", "in_progress", now.Add(-10*time.Minute))
	ins(tenant, "00000000000000a3", "cart", "production", "neutral", "completed", now.Add(-72*time.Hour)) // out of range
	ins(other, "00000000000000b1", "checkout", "production", "regression", "completed", now.Add(-time.Hour))
	for _, op := range []struct{ name, verdict, reasons string }{
		{"GET /b", "neutral", `{"compared with baseline"}`},
		{"GET /a", "regression", `{"compared with baseline","p95 latency +275% (48.0 ms -> 180.0 ms)"}`},
	} {
		if _, err := st.DB.Exec(ctx, `INSERT INTO deployment_operations (tenant_id, deployment_id, operation, baseline, concurrent, candidate, verdict, reasons)
			VALUES ($1,'00000000000000a1',$2,'{"count":600,"p95_ms":48}','{}','{"count":600,"p95_ms":180}',$3,$4::text[])`, tenant, op.name, op.verdict, op.reasons); err != nil {
			t.Fatal(err)
		}
	}
	// Same deployment id in another tenant: must never leak.
	if _, err := st.DB.Exec(ctx, `INSERT INTO deployment_operations (tenant_id, deployment_id, operation, verdict) VALUES ($1,'00000000000000a1','GET /secret','regression')`, other); err != nil {
		t.Fatal(err)
	}

	list := func(q string) []Deployment {
		t.Helper()
		rec := httptest.NewRecorder()
		srv.deploymentsList(rec, httptest.NewRequest("GET", "/api/deployments?"+q, nil), Session{TenantID: tenant})
		if rec.Code != 200 {
			t.Fatalf("%s: %d %s", q, rec.Code, rec.Body)
		}
		var out []Deployment
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	all := list("")
	if len(all) != 2 || all[0].ID != "00000000000000a2" || all[1].ID != "00000000000000a1" {
		t.Fatalf("list (newest first, tenant and range scoped): %+v", all)
	}
	d := all[1]
	if d.Regressions != 1 || d.Candidate.Count != 1200 || d.Baseline.P95MS != 48 || !d.Final || d.VerdictAt == nil || d.PreviousVersion != "1.4.2" {
		t.Fatalf("kpis %+v", d)
	}
	if got := list("verdict=regression"); len(got) != 1 || got[0].Service != "checkout" {
		t.Fatalf("verdict filter %+v", got)
	}
	if got := list("env=staging&service=cart"); len(got) != 1 || got[0].ID != "00000000000000a2" {
		t.Fatalf("env/service filter %+v", got)
	}
	// env takes a comma-separated list (= ANY of a text[] parameter).
	if got := list("env=staging,production"); len(got) != 2 {
		t.Fatalf("env list %+v", got)
	}
	if got := list("env=production,qa"); len(got) != 1 || got[0].ID != "00000000000000a1" {
		t.Fatalf("env list with an empty environment %+v", got)
	}
	if got := list("env=production"); len(got) != 1 || got[0].ID != "00000000000000a1" {
		t.Fatalf("one env %+v", got)
	}
	rec := httptest.NewRecorder()
	srv.deploymentsList(rec, httptest.NewRequest("GET", "/api/deployments?env=production,x'%20OR%201=1--", nil), Session{TenantID: tenant})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("invalid env item: %d %s", rec.Code, rec.Body)
	}
	if got := list("status=in_progress"); len(got) != 1 {
		t.Fatalf("status filter %+v", got)
	}

	get := func(tn, id string) (int, DeploymentDetail) {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/api/deployments/"+id, nil)
		req.SetPathValue("id", id)
		srv.deploymentGet(rec, req, Session{TenantID: tn})
		var out DeploymentDetail
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec.Code, out
	}
	code, det := get(tenant, "00000000000000a1")
	if code != 200 || len(det.Ops) != 2 || det.Ops[0].Operation != "GET /a" || det.Ops[0].Comparison != "baseline" ||
		len(det.Ops[0].Reasons) != 1 || det.Ops[0].Candidate.P95MS != 180 || len(det.Timeline) != 2 || det.Timeline[1].NewCount != 40 {
		t.Fatalf("detail %d %+v", code, det)
	}
	if code, _ := get(tenant, "00000000000000b1"); code != 404 {
		t.Fatalf("another tenant's deployment: %d", code)
	}
	if code, _ := get(other, "00000000000000a2"); code != 404 {
		t.Fatalf("another tenant's deployment: %d", code)
	}
	if code, det := get(other, "00000000000000b1"); code != 200 || len(det.Ops) != 0 {
		t.Fatalf("other tenant sees only its own operations: %d %+v", code, det.Ops)
	}
}
