//go:build integration

package api

import (
	"context"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// seedSLI writes minutes of SLI rollups as the Flink job would: 100 requests
// a minute, `errors` failed, 90 at or under 50 ms and 10 at (250, 500] ms.
func seedSLI(t *testing.T, st *store.Store, tenant, env, service, op string, minutes, errors int) {
	t.Helper()
	end := sloWindowEnd(time.Now())
	hist := make([]int64, len(latencyBoundsMS)+1)
	hist[3], hist[6] = 90, 10
	for i := 1; i <= minutes; i++ {
		if _, err := st.DB.Exec(context.Background(), `
			INSERT INTO slo_sli_minute (tenant_id, environment, service, operation, minute, total, errors, hist)
			VALUES ($1,$2,$3,$4,$5,100,$6,$7)`, tenant, env, service, op, end.Add(-time.Duration(i)*time.Minute), errors, hist); err != nil {
			t.Fatal(err)
		}
	}
}

func TestSLOsCRUDEvaluationAndIsolation(t *testing.T) {
	_, ts, st, _ := setupIntegration(t)
	alice, aliceTenant := signupClient(t, ts.URL)
	bob, bobTenant := signupClient(t, ts.URL)
	seedSLI(t, st, aliceTenant, "production", "checkout", "*", 120, 1)
	seedSLI(t, st, aliceTenant, "production", "checkout", "POST /orders", 120, 1)
	// The same service of another tenant, much worse: must never leak into alice's numbers.
	seedSLI(t, st, bobTenant, "production", "checkout", "*", 120, 90)

	def := map[string]any{"name": "Checkout availability", "environment": "production", "service": "checkout", "operation": "*",
		"sli": "availability", "objective": 0.99, "window_days": 30}
	var created SLO
	if code := alice.do("POST", "/api/slos", def, &created); code != 201 || !sloIDRe.MatchString(created.ID) || created.Version != 1 {
		t.Fatalf("create: %d %+v", code, created)
	}
	if code := alice.do("POST", "/api/slos", def, nil); code != 409 {
		t.Fatalf("duplicate name: %d", code)
	}
	for i, bad := range []map[string]any{
		{"name": "x", "environment": "production", "service": "checkout", "sli": "latency", "latency_threshold_ms": 300, "objective": 0.99, "window_days": 30},
		{"name": "x", "environment": "nope", "service": "checkout", "sli": "availability", "objective": 0.99, "window_days": 30},
		{"name": "x", "environment": "production", "service": "checkout", "sli": "availability", "objective": 1.5, "window_days": 30},
		{"name": "x", "tenant_id": bobTenant, "environment": "production", "service": "checkout", "sli": "availability", "objective": 0.99, "window_days": 30},
	} {
		if code := alice.do("POST", "/api/slos", bad, nil); code != 400 {
			t.Fatalf("invalid %d: %d", i, code)
		}
	}

	// List: 12,000 requests, 120 failed: SLI 0.99, the whole budget spent.
	var list []SLO
	if code := alice.do("GET", "/api/slos?range=1h", nil, &list); code != 200 || len(list) != 1 {
		t.Fatalf("list: %d %d", code, len(list))
	}
	s := list[0].Status
	if s == nil || s.Total != 12000 || s.Bad != 120 || s.SLI == nil || !near(*s.SLI, 0.99) || !near(s.Budget, 0) || s.State != sloExhausted {
		t.Fatalf("status: %+v", s)
	}
	if !near(s.BurnRates["5m"], 1) || !near(s.BurnRates["1h"], 1) || s.Coverage <= 0 || s.Coverage >= 0.01 {
		t.Fatalf("burn/coverage: %+v %v", s.BurnRates, s.Coverage)
	}
	if len(list[0].Spark) == 0 {
		t.Fatal("no sparkline")
	}

	// Detail with series.
	var got SLO
	if code := alice.do("GET", "/api/slos/"+created.ID+"?range=6h", nil, &got); code != 200 || got.Series == nil || got.Status == nil {
		t.Fatalf("get: %d %+v", code, got)
	}
	if got.Series.Step != 60 || len(got.Series.SLI) < 100 || !near(got.Series.SLI[len(got.Series.SLI)-1][1], 0.99) {
		t.Fatalf("series: %+v", got.Series.SLI)
	}
	if b := got.Series.Burn[len(got.Series.Burn)-1][1]; !near(b, 1) {
		t.Fatalf("burn series %v", b)
	}

	// Preview of an unsaved latency SLO under 250 ms: 10% are slower, so 0.9.
	var pv SLO
	prev := map[string]any{"environment": "production", "service": "checkout", "operation": "POST /orders", "sli": "latency",
		"latency_threshold_ms": 250, "objective": 0.95, "window_days": 7}
	if code := alice.do("POST", "/api/slos/preview?range=1h", prev, &pv); code != 200 || pv.Status == nil || pv.Status.SLI == nil || !near(*pv.Status.SLI, 0.9) {
		t.Fatalf("preview: %d %+v", code, pv.Status)
	}
	if !near(pv.Status.BurnRates["1h"], 2) || pv.Status.State != sloExhausted {
		t.Fatalf("preview burn: %+v", pv.Status)
	}
	// Under 500 ms everything is good.
	prev["latency_threshold_ms"] = 500
	if code := alice.do("POST", "/api/slos/preview", prev, &pv); code != 200 || !near(*pv.Status.SLI, 1) || pv.Status.State != sloOK {
		t.Fatalf("preview 500: %d %+v", code, pv.Status)
	}
	// A service without traffic is no_data, never healthy.
	prev["service"] = "ghost"
	if code := alice.do("POST", "/api/slos/preview", prev, &pv); code != 200 || pv.Status.State != sloNoData || pv.Status.SLI != nil {
		t.Fatalf("preview no data: %d %+v", code, pv.Status)
	}

	// Update: a new version; the portal may send back what it read.
	got.Objective = 0.95
	got.Name = "Checkout availability 95"
	var upd SLO
	if code := alice.do("PUT", "/api/slos/"+created.ID, got, &upd); code != 200 || upd.Version != 2 || upd.Objective != 0.95 {
		t.Fatalf("update: %d %+v", code, upd)
	}
	if code := alice.do("GET", "/api/slos/"+created.ID, nil, &got); code != 200 || got.Status.State != sloOK || !near(got.Status.Budget, 0.8) {
		t.Fatalf("after update: %+v", got.Status)
	}

	// Another tenant cannot see, change or delete it, and sees its own data only.
	var bobList []SLO
	if code := bob.do("GET", "/api/slos", nil, &bobList); code != 200 || len(bobList) != 0 {
		t.Fatalf("bob list: %d %d", code, len(bobList))
	}
	for _, m := range []string{"GET", "PUT", "DELETE"} {
		if code := bob.do(m, "/api/slos/"+created.ID, def, nil); code != 404 {
			t.Fatalf("bob %s: %d", m, code)
		}
	}
	if code := bob.do("POST", "/api/slos/preview", map[string]any{"environment": "production", "service": "checkout", "sli": "availability", "objective": 0.99, "window_days": 30}, &pv); code != 200 || !near(*pv.Status.SLI, 0.1) {
		t.Fatalf("bob preview: %d %+v", code, pv.Status)
	}
	if code := alice.do("GET", "/api/slos/not-an-id", nil, nil); code != 404 {
		t.Fatalf("garbage id: %d", code)
	}
	if code := alice.do("GET", "/api/slos?range=99y", nil, nil); code != 400 {
		t.Fatalf("bad range: %d", code)
	}

	if code := alice.do("DELETE", "/api/slos/"+created.ID, nil, nil); code != 204 {
		t.Fatalf("delete: %d", code)
	}
	if code := alice.do("DELETE", "/api/slos/"+created.ID, nil, nil); code != 404 {
		t.Fatalf("delete again: %d", code)
	}
}

func TestSLOLimitPerTenant(t *testing.T) {
	_, ts, st, _ := setupIntegration(t)
	c, tenant := signupClient(t, ts.URL)
	for i := 0; i < maxSLOsPerTenant; i++ {
		if _, err := st.DB.Exec(context.Background(), `INSERT INTO slos (id, tenant_id, name, environment, service, sli, objective, window_days)
			VALUES ($1, $2, $3, 'production', 'svc', 'availability', 0.99, 30)`, randomHex(8), tenant, randomHex(6)); err != nil {
			t.Fatal(err)
		}
	}
	def := map[string]any{"name": "one too many", "environment": "production", "service": "checkout", "sli": "availability", "objective": 0.99, "window_days": 30}
	if code := c.do("POST", "/api/slos", def, nil); code != 409 {
		t.Fatalf("limit: %d", code)
	}
}
