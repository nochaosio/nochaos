//go:build integration

package api

import (
	"context"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/alerts"
)

func signupClient(t *testing.T, base string) (*client, string) {
	t.Helper()
	c := newClient(t, base)
	name := "al" + uniq()
	var out struct{ Tenant string }
	if code := c.do("POST", "/api/auth/signup", map[string]string{"email": name + "@example.com", "username": name, "password": "a-long-password"}, &out); code != 201 {
		t.Fatalf("signup: %d", code)
	}
	return c, out.Tenant
}

func TestAlertRulesCRUDAndIsolation(t *testing.T) {
	_, ts, st, _ := setupIntegration(t)
	alice, aliceTenant := signupClient(t, ts.URL)
	bob, _ := signupClient(t, ts.URL)

	rule := map[string]any{"name": "checkout errors", "kind": "apm", "op": ">", "threshold": 0.05, "window_s": 300, "for_s": 60,
		"severity": "critical", "enabled": true, "config": map[string]string{"service": "checkout", "metric": "error_rate"}}
	var created alerts.Rule
	if code := alice.do("POST", "/api/alerts", rule, &created); code != 201 || !alerts.ValidID(created.ID) {
		t.Fatalf("create: %d %+v", code, created)
	}

	// Every kind the API validates must also pass the database check, or saving
	// the rule fails with a 500.
	rumRule := map[string]any{"name": "slow lcp", "kind": "rum", "op": ">", "threshold": 2500, "window_s": 900, "for_s": 0,
		"severity": "warning", "enabled": true, "config": map[string]string{"metric": "lcp_p75", "url": "https://shop.example/checkout"}}
	var rumCreated alerts.Rule
	if code := alice.do("POST", "/api/alerts", rumRule, &rumCreated); code != 201 || rumCreated.Kind != alerts.KindRUM {
		t.Fatalf("create rum rule: %d %+v", code, rumCreated)
	}

	// Invalid input is a 400, never a 500.
	bad := map[string]any{"name": "x", "kind": "logs", "op": ">", "threshold": 1, "window_s": 300, "severity": "info", "config": map[string]string{"query": "a | delete"}}
	if code := alice.do("POST", "/api/alerts", bad, nil); code != 400 {
		t.Fatalf("invalid rule: %d", code)
	}
	unknownEnv := map[string]any{"name": "x", "kind": "metrics", "op": ">", "threshold": 1, "window_s": 300, "severity": "info", "environment": "nope", "config": map[string]string{"query": "up"}}
	if code := alice.do("POST", "/api/alerts", unknownEnv, nil); code != 400 {
		t.Fatalf("unknown environment: %d", code)
	}

	// Another tenant cannot see, change or delete the rule.
	var list []alerts.View
	if code := bob.do("GET", "/api/alerts", nil, &list); code != 200 || len(list) != 0 {
		t.Fatalf("bob list: %d %d", code, len(list))
	}
	for _, m := range []string{"GET", "PUT", "DELETE"} {
		if code := bob.do(m, "/api/alerts/"+created.ID, rule, nil); code != 404 {
			t.Fatalf("bob %s: %d", m, code)
		}
	}
	if code := alice.do("GET", "/api/alerts/not-a-uuid", nil, nil); code != 404 {
		t.Fatalf("garbage id: %d", code)
	}

	// State and history as written by the alerter.
	as := &alerts.Store{DB: st.DB}
	v, err := as.Get(context.Background(), aliceTenant, created.ID)
	if err != nil || v.Status != nil {
		t.Fatalf("get: %v %+v", err, v.Status)
	}
	now := time.Now()
	val := 0.2
	if err := as.Save(context.Background(), &v.Rule, nil, alerts.Status{State: alerts.Firing, Since: now, LastEval: now, Value: &val}); err != nil {
		t.Fatal(err)
	}
	var sum alertSummary
	if code := alice.do("GET", "/api/alerts/summary", nil, &sum); code != 200 || len(sum.Firing) != 1 || len(sum.Recent) != 1 || sum.Recent[0].To != alerts.Firing {
		t.Fatalf("summary: %d %+v", code, sum)
	}
	var bobSum alertSummary
	if bob.do("GET", "/api/alerts/summary", nil, &bobSum); bobSum.Total != 0 || len(bobSum.Recent) != 0 {
		t.Fatalf("bob sees alice's alerts: %+v", bobSum)
	}

	// The portal sends back the view it read (with status): that must be accepted.
	var view map[string]any
	alice.do("GET", "/api/alerts/"+created.ID, nil, &view)
	view["enabled"] = false
	if code := alice.do("PUT", "/api/alerts/"+created.ID, view, nil); code != 200 {
		t.Fatalf("update from view: %d", code)
	}

	// Editing resets the state; deleting removes it.
	rule["threshold"] = 0.1
	if code := alice.do("PUT", "/api/alerts/"+created.ID, rule, nil); code != 200 {
		t.Fatalf("update: %d", code)
	}
	if v, _ := as.Get(context.Background(), aliceTenant, created.ID); v.Status != nil || v.Threshold != 0.1 {
		t.Fatalf("update must reset state: %+v", v)
	}
	if code := alice.do("DELETE", "/api/alerts/"+created.ID, nil, nil); code != 204 {
		t.Fatalf("delete: %d", code)
	}
}

func TestAlertRuleLimit(t *testing.T) {
	_, ts, _, _ := setupIntegration(t)
	c, _ := signupClient(t, ts.URL)
	rule := map[string]any{"name": "r", "kind": "metrics", "op": ">", "threshold": 1, "window_s": 300, "severity": "info", "config": map[string]string{"query": "up"}}
	for i := 0; i < 10; i++ {
		if code := c.do("POST", "/api/alerts", rule, nil); code != 201 {
			t.Fatalf("rule %d: %d", i, code)
		}
	}
	if code := c.do("POST", "/api/alerts", rule, nil); code != 409 {
		t.Fatalf("11th rule on starter: %d", code)
	}
}
