//go:build integration

package api

import (
	"context"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/alerts"
)

// Issue #94 item 5: an slo rule created through the API ("Notify when it
// breaches" on the SLO page) evaluates with the SLO's burn-rate alerts: a
// fast burn reaches the page threshold, a healthy SLO stays below it, a
// deleted SLO is an error. notify_on and channel_ids round-trip.
func TestSLOAlertRule(t *testing.T) {
	_, ts, st, _ := setupIntegration(t)
	alice, aliceTenant := signupClient(t, ts.URL)
	bob, _ := signupClient(t, ts.URL)
	// 10% errors over the last 2 hours of a 99.9% SLO: burn 100 everywhere.
	seedSLI(t, st, aliceTenant, "production", "checkout", "*", 120, 10)

	var slo SLO
	def := map[string]any{"name": "Checkout availability", "environment": "production", "service": "checkout", "operation": "*",
		"sli": "availability", "objective": 0.999, "window_days": 30}
	if code := alice.do("POST", "/api/slos", def, &slo); code != 201 {
		t.Fatalf("create slo: %d", code)
	}
	rule := map[string]any{"name": "Checkout SLO breach", "kind": "slo", "severity": "critical", "enabled": true,
		"config": map[string]string{"slo": slo.ID, "metric": "page"}, "notify_on": []string{"error", "firing"}, "renotify_every_s": 3600}
	var created alerts.Rule
	if code := alice.do("POST", "/api/alerts", rule, &created); code != 201 || created.Op != ">=" || created.Threshold != 1 {
		t.Fatalf("create slo rule: %d %+v", code, created)
	}
	if len(created.NotifyOn) != 2 || created.NotifyOn[0] != "firing" || created.RenotifyEveryS != 3600 || created.ChannelIDs == nil {
		t.Fatalf("notification options in the answer: %+v", created)
	}
	// Another account cannot point a rule at alice's SLO.
	if code := bob.do("POST", "/api/alerts", rule, nil); code != 400 {
		t.Fatalf("foreign slo: %d", code)
	}
	if code := alice.do("POST", "/api/alerts", map[string]any{"name": "x", "kind": "apm", "severity": "info", "window_s": 300, "op": ">",
		"config": map[string]string{"service": "a", "metric": "error_rate"}, "channel_ids": []string{"00000000-0000-0000-0000-000000000000"}}, nil); code != 400 {
		t.Fatalf("unknown channel: %d", code)
	}

	src := &SLOAlerts{DB: st.DB}
	res := src.EvaluateSLO(context.Background(), aliceTenant, slo.ID, "page")
	if res.Err != nil || !res.HasData || res.Value < 1 {
		t.Fatalf("fast burn must reach the page threshold: %+v", res)
	}
	var pv struct {
		HasData  bool    `json:"has_data"`
		Value    float64 `json:"value"`
		Breached bool    `json:"breached"`
	}
	if code := alice.do("POST", "/api/alerts/preview", rule, &pv); code != 200 || !pv.HasData || !pv.Breached {
		t.Fatalf("preview: %d %+v", code, pv)
	}
	if r := src.EvaluateSLO(context.Background(), "someone-else", slo.ID, "page"); r.Err == nil {
		t.Fatal("another tenant's SLO is not found")
	}

	// Healthy SLO: no errors, below 1.
	if _, err := st.DB.Exec(context.Background(), `UPDATE slo_sli_minute SET errors=0 WHERE tenant_id=$1`, aliceTenant); err != nil {
		t.Fatal(err)
	}
	if r := src.EvaluateSLO(context.Background(), aliceTenant, slo.ID, "page"); r.Err != nil || !r.HasData || r.Value != 0 {
		t.Fatalf("healthy: %+v", r)
	}
	if code := alice.do("DELETE", "/api/slos/"+slo.ID, nil, nil); code != 204 {
		t.Fatalf("delete slo: %d", code)
	}
	if r := src.EvaluateSLO(context.Background(), aliceTenant, slo.ID, "page"); r.Err == nil {
		t.Fatal("a deleted SLO is an error")
	}
}
