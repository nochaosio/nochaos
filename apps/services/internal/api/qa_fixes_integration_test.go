//go:build integration

package api

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/alerts"
	"github.com/nochaosio/nochaos/apps/services/internal/probes"
)

// Regression tests for the real-browser QA campaign of 2026-11.

// PUT /api/incidents/{id}: status through every state, severity, edits,
// resolve, reopen and resolve again, with resolved_at and MTTR (the portal
// bug was in the page; this pins the API contract it relies on).
func TestIncidentStatusTransitionsAndMTTR(t *testing.T) {
	_, ts, st, _ := setupIntegration(t)
	c, tenant := signupClient(t, ts.URL)
	type answer struct {
		Incident Incident         `json:"incident"`
		Timeline []map[string]any `json:"timeline"`
	}
	var got answer
	if code := c.do("POST", "/api/incidents", map[string]any{"title": "Checkout errors", "severity": "sev3"}, &got); code != 201 || got.Incident.Status != "investigating" || got.Incident.ResolvedAt != nil {
		t.Fatalf("create: %d %+v", code, got.Incident)
	}
	id := got.Incident.ID
	// Started an hour ago, so the MTTR has a known size.
	if _, err := st.DB.Exec(context.Background(), `UPDATE incidents SET started_at = now() - interval '1 hour' WHERE tenant_id = $1 AND id = $2`, tenant, id); err != nil {
		t.Fatal(err)
	}
	put := func(body map[string]any) answer {
		t.Helper()
		var a answer
		if code := c.do("PUT", "/api/incidents/"+id, body, &a); code != 200 {
			t.Fatalf("PUT %v: %d", body, code)
		}
		return a
	}
	for _, status := range []string{"identified", "monitoring"} {
		if a := put(map[string]any{"status": status}); a.Incident.Status != status || a.Incident.ResolvedAt != nil {
			t.Fatalf("%s: %+v", status, a.Incident)
		}
	}
	a := put(map[string]any{"severity": "sev1", "title": "Checkout down", "summary": "Bad deploy", "commander": "ana"})
	if a.Incident.Severity != "sev1" || a.Incident.Title != "Checkout down" || a.Incident.Summary != "Bad deploy" || a.Incident.Commander != "ana" || a.Incident.Status != "monitoring" {
		t.Fatalf("edit: %+v", a.Incident)
	}
	a = put(map[string]any{"status": "resolved"})
	if a.Incident.Status != "resolved" || a.Incident.ResolvedAt == nil {
		t.Fatalf("resolve: %+v", a.Incident)
	}
	firstResolved := *a.Incident.ResolvedAt
	// Editing a resolved incident keeps its resolution time.
	if a = put(map[string]any{"summary": "Postmortem: rollback"}); a.Incident.ResolvedAt == nil || !a.Incident.ResolvedAt.Equal(firstResolved) {
		t.Fatalf("edit after resolve: %+v", a.Incident)
	}
	var list struct {
		Resolved int      `json:"resolved_30d"`
		Open     int      `json:"open"`
		MTTR     *float64 `json:"mttr_seconds_30d"`
	}
	if code := c.do("GET", "/api/incidents", nil, &list); code != 200 || list.Resolved != 1 || list.Open != 0 || list.MTTR == nil || *list.MTTR < 3590 || *list.MTTR > 3700 {
		t.Fatalf("mttr: %d %+v", code, list)
	}
	// Reopen clears resolved_at; resolving again sets a new one.
	if a = put(map[string]any{"status": "investigating"}); a.Incident.ResolvedAt != nil {
		t.Fatalf("reopen: %+v", a.Incident)
	}
	if code := c.do("GET", "/api/incidents", nil, &list); code != 200 || list.Open != 1 || list.Resolved != 0 || list.MTTR != nil {
		t.Fatalf("after reopen: %d %+v", code, list)
	}
	if a = put(map[string]any{"status": "resolved"}); a.Incident.ResolvedAt == nil || a.Incident.ResolvedAt.Before(firstResolved) {
		t.Fatalf("resolve again: %+v", a.Incident)
	}
	kinds := map[string]int{}
	for _, e := range a.Timeline {
		k, _ := e["kind"].(string)
		kinds[k]++
	}
	if kinds["status"] != 5 || kinds["severity"] != 1 || kinds["title"] != 1 || kinds["commander"] != 1 {
		t.Fatalf("timeline: %v", kinds)
	}
	for _, bad := range []map[string]any{{"status": "closed"}, {"severity": "p0"}, {"title": ""}} {
		if code := c.do("PUT", "/api/incidents/"+id, bad, nil); code != 400 {
			t.Fatalf("%v: %d", bad, code)
		}
	}
}

// Broken PromQL and LogsQL were saved and then sat in Error.
func TestAlertRuleQueryCheckedOnSave(t *testing.T) {
	srv, ts, _, _ := setupIntegration(t)
	be := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query().Get("query")
		switch {
		case r.URL.Path == "/api/v1/query" && strings.Count(q, "(") != strings.Count(q, ")"):
			w.WriteHeader(http.StatusUnprocessableEntity)
			_, _ = io.WriteString(w, `{"status":"error","errorType":"422","error":"cannot parse query: unexpected end of stream"}`)
		case r.URL.Path == "/select/logsql/stats_query" && strings.Contains(q, "AND ()"):
			w.WriteHeader(http.StatusBadRequest)
			_, _ = io.WriteString(w, "cannot parse query: missing ')'")
		default:
			_, _ = io.WriteString(w, `{"status":"success","data":{"resultType":"vector","result":[]}}`)
		}
	}))
	defer be.Close()
	srv.client = be.Client()
	srv.backendURL = func(component, tenant string) string { return be.URL }
	c, _ := signupClient(t, ts.URL)

	rule := func(kind, q string) map[string]any {
		return map[string]any{"name": "q " + kind, "kind": kind, "op": ">", "threshold": 1, "window_s": 300, "severity": "info", "enabled": true,
			"config": map[string]string{"query": q}}
	}
	var e struct{ Error string }
	if code := c.do("POST", "/api/alerts", rule("metrics", "sum(rate(x[5m]"), &e); code != 400 || !strings.Contains(e.Error, "unexpected end of stream") {
		t.Fatalf("broken PromQL: %d %q", code, e.Error)
	}
	if code := c.do("POST", "/api/alerts", rule("logs", "foo AND ("), &e); code != 400 || !strings.Contains(e.Error, "missing ')'") {
		t.Fatalf("broken LogsQL: %d %q", code, e.Error)
	}
	var ok alerts.Rule
	if code := c.do("POST", "/api/alerts", rule("metrics", "sum(rate(x[5m]))"), &ok); code != 201 {
		t.Fatalf("valid PromQL: %d", code)
	}
	if code := c.do("PUT", "/api/alerts/"+ok.ID, rule("metrics", "sum(rate(x[5m]"), nil); code != 400 {
		t.Fatalf("broken PromQL on update: %d", code)
	}
	// The backend down: the save goes through, the evaluator reports later.
	srv.backendURL = func(component, tenant string) string { return "http://127.0.0.1:1" }
	if code := c.do("POST", "/api/alerts", rule("logs", "foo AND ("), nil); code != 201 {
		t.Fatalf("unreachable backend must not block the save: %d", code)
	}
}

// A personal account has no organization name: the invitation names the owner.
func TestInvitationNamesPersonalAccount(t *testing.T) {
	srv, ts, st, _ := setupIntegration(t)
	_, tenant := signupClient(t, ts.URL)
	tn, err := st.Tenant(context.Background(), tenant)
	if err != nil {
		t.Fatal(err)
	}
	u, err := st.UserByID(context.Background(), tn.UserID)
	if err != nil {
		t.Fatal(err)
	}
	if got := srv.invitationAccountName(context.Background(), tenant); tn.OrgName != "" || got != u.Username+"'s account" {
		t.Fatalf("org %q, name %q", tn.OrgName, got)
	}
}

// LLM settings and price changes wrote no audit row.
func TestLLMChangesAreAudited(t *testing.T) {
	_, ts, st, _ := setupIntegration(t)
	c, tenant := signupClient(t, ts.URL)
	if code := c.do("PUT", "/api/llm/settings", map[string]any{"attribution": "", "monthly_budget_usd": 50, "loop_tool_calls": 5, "runaway_calls": 25}, nil); code != 200 {
		t.Fatalf("settings: %d", code)
	}
	if code := c.do("PUT", "/api/llm/prices", map[string]any{"model": "my-model", "provider": "self", "input": 1, "output": 2}, nil); code != 200 {
		t.Fatalf("price: %d", code)
	}
	req, _ := http.NewRequest("DELETE", ts.URL+"/api/llm/prices/my-model", nil)
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 204 {
		t.Fatalf("price delete: %d", resp.StatusCode)
	}
	rows, err := st.DB.Query(context.Background(), `SELECT action, target_id, details::text FROM audit_events WHERE tenant_id=$1 AND action LIKE 'llm.%' ORDER BY id`, tenant)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var got []string
	for rows.Next() {
		var a, target, details string
		if err := rows.Scan(&a, &target, &details); err != nil {
			t.Fatal(err)
		}
		got = append(got, a+" "+target+" "+details)
	}
	if len(got) != 3 || !strings.HasPrefix(got[0], "llm.settings_update") || !strings.Contains(got[0], `"monthly_budget_usd": 50`) ||
		!strings.HasPrefix(got[1], "llm.price_set my-model") || !strings.Contains(got[1], `"output": 2`) || !strings.HasPrefix(got[2], "llm.price_delete my-model") {
		t.Fatalf("audit rows: %q", got)
	}
}

// Deleting a probe or an SLO left the rules that watched it in "no data".
func TestDeletingProbeOrSLORemovesItsRules(t *testing.T) {
	_, ts, st, _ := setupIntegration(t)
	ctx := context.Background()
	c, tenant := signupClient(t, ts.URL)

	p := probes.Probe{TenantID: tenant, Name: "Login API", Target: "example.com", Module: "http_2xx", IntervalS: 60, TimeoutS: 5, Enabled: true}
	if err := (&probes.Store{DB: st.DB}).Create(ctx, &p); err != nil {
		t.Fatal(err)
	}
	probeRule := map[string]any{"name": "Login API is down", "kind": "probe", "op": ">=", "threshold": 2, "window_s": 300, "severity": "critical", "enabled": true,
		"config": map[string]string{"probe": p.ID, "metric": "failures"}}
	for range 2 {
		if code := c.do("POST", "/api/alerts", probeRule, nil); code != 201 {
			t.Fatalf("probe rule: %d", code)
		}
	}
	var slo SLO
	if code := c.do("POST", "/api/slos", map[string]any{"name": "Checkout", "environment": "production", "service": "checkout", "operation": "*",
		"sli": "availability", "objective": 0.999, "window_days": 30}, &slo); code != 201 {
		t.Fatalf("slo: %d", code)
	}
	if code := c.do("POST", "/api/alerts", map[string]any{"name": "SLO page", "kind": "slo", "severity": "critical", "enabled": true,
		"config": map[string]string{"slo": slo.ID, "metric": "page"}}, nil); code != 201 {
		t.Fatalf("slo rule: %d", code)
	}
	other := map[string]any{"name": "unrelated", "kind": "apm", "op": ">", "threshold": 0.05, "window_s": 300, "severity": "info", "enabled": true,
		"config": map[string]string{"service": "checkout", "metric": "error_rate"}}
	if code := c.do("POST", "/api/alerts", other, nil); code != 201 {
		t.Fatalf("apm rule: %d", code)
	}

	del := func(path string) (int, string) {
		req, _ := http.NewRequest("DELETE", ts.URL+path, nil)
		req.Header.Set("Content-Type", "application/json")
		resp, err := c.http.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode, resp.Header.Get("X-Alert-Rules-Deleted")
	}
	if code, n := del("/api/probes/" + p.ID); code != 204 || n != "2" {
		t.Fatalf("delete probe: %d, %s rules", code, n)
	}
	if code, n := del("/api/slos/" + slo.ID); code != 204 || n != "1" {
		t.Fatalf("delete slo: %d, %s rules", code, n)
	}
	var list []alerts.View
	if code := c.do("GET", "/api/alerts", nil, &list); code != 200 || len(list) != 1 || list[0].Name != "unrelated" {
		t.Fatalf("rules left: %d %+v", code, list)
	}
	var n int
	if err := st.DB.QueryRow(ctx, `SELECT count(*) FROM audit_events WHERE tenant_id=$1 AND action='alert_rule.delete' AND details->>'reason' IS NOT NULL`, tenant).Scan(&n); err != nil || n != 3 {
		t.Fatalf("audited rule deletions: %d %v", n, err)
	}
	if err := st.DB.QueryRow(ctx, `SELECT count(*) FROM audit_events WHERE tenant_id=$1 AND action IN ('probe.delete', 'slo.delete')`, tenant).Scan(&n); err != nil || n != 2 {
		t.Fatalf("audited object deletions: %d %v", n, err)
	}
	if code, _ := del("/api/probes/" + p.ID); code != 404 {
		t.Fatalf("second delete: %d", code)
	}
}
