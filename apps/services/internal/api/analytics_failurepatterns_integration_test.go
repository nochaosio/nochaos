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

func TestFailurePatternsIntegration(t *testing.T) {
	srv, _, st, _ := setupIntegration(t)
	srv.parseRangeFn = func(*http.Request, string) (string, error) { return "24h", nil }
	ctx := context.Background()
	tenant, other := uniq(), uniq()
	now := time.Now().UTC().Truncate(time.Second)
	ins := func(tn, id, env, kind, caller, callee, status string, started time.Time, lastSeen time.Time, ended *time.Time, evidence string) {
		t.Helper()
		_, err := st.DB.Exec(ctx, `INSERT INTO failure_patterns (tenant_id, id, environment, kind, caller, callee, operation, started_at, last_seen,
			ended_at, status, confidence, severity, summary, evidence, sample_traces)
			VALUES ($1,$2,$3,$4,$5,$6,'POST /charge',$7,$8,$9,$10,'likely','high','summary',$11::jsonb,'{0af7651916cd43dd8448eb211c80319c}')`,
			tn, id, env, kind, caller, callee, started, lastSeen, ended, status, evidence)
		if err != nil {
			t.Fatal(err)
		}
	}
	endedA := now.Add(-110 * time.Minute)
	ins(tenant, "00000000000000a1", "production", "retry_storm", "checkout", "payment", "resolved", now.Add(-2*time.Hour), endedA, &endedA,
		`{"attempts_distribution":[{"attempts":"1","requests":3}],"retry_ratio":0.4}`)
	ins(tenant, "00000000000000a2", "production", "cascade", "frontend", "checkout", "active", now.Add(-5*time.Minute), now.Add(-time.Minute), nil,
		`{"hops":[{"service":"payment"},{"service":"checkout"},{"service":"frontend"}],"root_suspect":"payment"}`)
	ins(tenant, "00000000000000a3", "staging", "circuit_breaker", "cart", "redis", "active", now.Add(-3*time.Hour), now.Add(-2*time.Hour), nil, `{}`)
	endedOld := now.Add(-71 * time.Hour)
	ins(tenant, "00000000000000a4", "production", "retry_storm", "checkout", "payment", "resolved", now.Add(-72*time.Hour), endedOld, &endedOld, `{}`)
	ins(other, "00000000000000b1", "production", "retry_storm", "checkout", "payment", "active", now.Add(-time.Minute), now, nil, `{"secret":true}`)

	list := func(q string) FailurePatternList {
		t.Helper()
		rec := httptest.NewRecorder()
		srv.failurePatternsList(rec, httptest.NewRequest("GET", "/api/failure-patterns?"+q, nil), Session{TenantID: tenant})
		if rec.Code != 200 {
			t.Fatalf("%s: %d %s", q, rec.Code, rec.Body)
		}
		var out FailurePatternList
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	all := list("")
	if len(all.Patterns) != 3 || all.Patterns[0].ID != "00000000000000a2" || all.Patterns[2].ID != "00000000000000a3" {
		t.Fatalf("list (newest first, tenant and range scoped): %+v", all.Patterns)
	}
	if all.Total != 3 || all.Counts["retry_storm"] != 1 || all.Counts["cascade"] != 1 || all.Counts["circuit_breaker"] != 1 || all.Active != 1 {
		t.Fatalf("counts %+v total %d active %d (the stale breaker is not active now)", all.Counts, all.Total, all.Active)
	}
	c := all.Patterns[0]
	if len(c.Chain) != 3 || c.Chain[0] != "payment" || c.EndedAt != nil || c.Stale || c.DurationS != 240 || c.Evidence != nil {
		t.Fatalf("cascade row %+v", c)
	}
	if !all.Patterns[2].Stale {
		t.Fatal("an active row without updates for 2 h is stale")
	}
	if got := list("kind=retry_storm"); len(got.Patterns) != 1 || got.Patterns[0].ID != "00000000000000a1" || got.Total != 3 {
		t.Fatalf("kind filter keeps the per-kind counts: %+v", got)
	}
	if got := list("service=payment"); len(got.Patterns) != 2 {
		t.Fatalf("service matches callee and cascade chain: %+v", got.Patterns)
	}
	if got := list("env=staging&status=active"); len(got.Patterns) != 1 || got.Patterns[0].Kind != "circuit_breaker" {
		t.Fatalf("env/status filter %+v", got.Patterns)
	}

	get := func(tn, id string) (int, FailurePattern) {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/api/failure-patterns/"+id, nil)
		req.SetPathValue("id", id)
		srv.failurePatternGet(rec, req, Session{TenantID: tn})
		var out FailurePattern
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec.Code, out
	}
	code, p := get(tenant, "00000000000000a1")
	if code != 200 || p.Kind != "retry_storm" || len(p.SampleTraces) != 1 || p.DurationS != 600 || p.EndedAt == nil {
		t.Fatalf("detail %d %+v", code, p)
	}
	var ev struct {
		RetryRatio float64 `json:"retry_ratio"`
	}
	if err := json.Unmarshal(p.Evidence, &ev); err != nil || ev.RetryRatio != 0.4 {
		t.Fatalf("evidence %s", p.Evidence)
	}
	if code, _ := get(tenant, "00000000000000b1"); code != 404 {
		t.Fatalf("another tenant's pattern: %d", code)
	}
	if code, _ := get(other, "00000000000000a1"); code != 404 {
		t.Fatalf("another tenant's pattern: %d", code)
	}

	// Retention deletes episodes that started more than 30 days ago.
	ins(tenant, "00000000000000a5", "production", "cascade", "a", "b", "resolved", now.Add(-31*24*time.Hour), now.Add(-31*24*time.Hour), &endedOld, `{}`)
	if err := srv.pruneStreamTables(ctx); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := st.DB.QueryRow(ctx, `SELECT count(*) FROM failure_patterns WHERE tenant_id = $1`, tenant).Scan(&n); err != nil || n != 4 {
		t.Fatalf("after retention: %d %v", n, err)
	}
}
