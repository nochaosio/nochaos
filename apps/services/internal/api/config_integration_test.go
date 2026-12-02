//go:build integration

package api

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/notify"
)

// rawDo does a request and returns the status and the body as text.
func (c *client) rawDo(method, path string, body any) (int, string) {
	c.t.Helper()
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, c.base+path, rd)
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, string(b)
}

type planOut struct {
	Items   []configAction `json:"items"`
	Summary map[string]int `json:"summary"`
	Applied bool           `json:"applied"`
	Error   string         `json:"error"`
	Errors  []configError  `json:"errors"`
}

func TestConfigAsCodeRoundTripAndApply(t *testing.T) {
	srv, ts, st, _ := setupIntegration(t)
	cipher, _ := notify.NewCipher("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f")
	srv.cfg.NotifyCipher = cipher
	ctx := context.Background()
	alice, tenant := signupClient(t, ts.URL)
	bob, _ := signupClient(t, ts.URL)

	// Configuration made in the portal, through the REST API.
	var ch notify.Channel
	if code := alice.do("POST", "/api/notification-channels", map[string]any{"kind": "slack", "name": "Ops", "url": "https://hooks.slack.com/services/T0/B0/secret123"}, &ch); code != 201 {
		t.Fatalf("channel: %d", code)
	}
	steps := []struct {
		path string
		body map[string]any
	}{
		{"/api/dashboards", map[string]any{"title": "Checkout", "panels": []map[string]any{{"title": "Errors", "source": "logs", "query": "count() FROM logs TIMESERIES"}}}},
		{"/api/slos", map[string]any{"name": "Checkout availability", "environment": "production", "service": "checkout", "sli": "availability", "objective": 0.999, "window_days": 28}},
		{"/api/alerts", map[string]any{"name": "Checkout errors", "kind": "apm", "op": ">", "threshold": 0.05, "window_s": 300, "severity": "critical", "enabled": true,
			"config": map[string]string{"service": "checkout", "metric": "error_rate"}, "channel_ids": []string{ch.ID}}},
		{"/api/alerts", map[string]any{"name": "Nightly backup", "kind": "heartbeat", "window_s": 86400, "severity": "warning", "enabled": true,
			"config": map[string]string{"heartbeat": "nightly"}}},
		{"/api/probes", map[string]any{"name": "Home", "target": "https://example.com", "module": "http_2xx"}},
	}
	for _, s := range steps {
		if code, body := alice.rawDo("POST", s.path, s.body); code != 201 {
			t.Fatalf("%s: %d %s", s.path, code, body)
		}
	}

	// Export, then plan and apply the export: nothing changes.
	for _, format := range []string{"yaml", "json"} {
		code, doc := alice.rawDo("GET", "/api/config/export?format="+format, nil)
		if code != 200 || strings.Contains(doc, "secret123") || strings.Contains(doc, "hb_") {
			t.Fatalf("export %s: %d\n%s", format, code, doc)
		}
		var p planOut
		if code := alice.do("POST", "/api/config/apply", map[string]any{"format": format, "document": doc}, &p); code != 200 || p.Summary["unchanged"] != 6 || len(p.Items) != 6 || !p.Applied {
			t.Fatalf("apply %s export: %d %+v\n%s", format, code, p, doc)
		}
	}
	// The derived names are now stored.
	var stamped int
	_ = st.DB.QueryRow(ctx, `SELECT (SELECT count(*) FROM dashboards WHERE tenant_id=$1 AND config_name='checkout')
		+ (SELECT count(*) FROM alert_rules WHERE tenant_id=$1 AND config_name IN ('checkout-errors','nightly-backup'))`, tenant).Scan(&stamped)
	if stamped != 3 {
		t.Fatalf("names not stored: %d", stamped)
	}
	// Another account sees none of it.
	if _, doc := bob.rawDo("GET", "/api/config/export?format=yaml", nil); strings.Contains(doc, "Checkout") {
		t.Fatalf("another account exported alice's configuration:\n%s", doc)
	}

	// A title change keeps the dashboard (same id); dry run first.
	_, doc := alice.rawDo("GET", "/api/config/export?format=yaml&kind=Dashboard&name=checkout", nil)
	var dashID string
	_ = st.DB.QueryRow(ctx, `SELECT id FROM dashboards WHERE tenant_id=$1`, tenant).Scan(&dashID)
	edited := strings.Replace(doc, "title: Checkout", "title: Checkout v2", 1)
	var p planOut
	if code := alice.do("POST", "/api/config/plan", map[string]any{"format": "yaml", "document": edited}, &p); code != 200 ||
		p.Items[0].Action != "update" || p.Items[0].Changes[0].Path != "title" || p.Items[0].ID != dashID {
		t.Fatalf("plan: %d %+v", code, p)
	}
	if code := alice.do("POST", "/api/config/apply", map[string]any{"format": "yaml", "document": edited, "dry_run": true}, &p); code != 200 || p.Applied {
		t.Fatalf("dry run: %d %+v", code, p)
	}
	title := func() string {
		var s string
		_ = st.DB.QueryRow(ctx, `SELECT title FROM dashboards WHERE tenant_id=$1 AND id=$2`, tenant, dashID).Scan(&s)
		return s
	}
	if title() != "Checkout" {
		t.Fatal("the dry run changed the dashboard")
	}
	if code := alice.do("POST", "/api/config/apply", map[string]any{"format": "yaml", "document": edited}, &p); code != 200 || title() != "Checkout v2" {
		t.Fatalf("apply: %d %+v %q", code, p, title())
	}

	// All or nothing: a valid SLO and a dashboard that clashes in the database.
	bad := `apiVersion: nochaos.io/v1
kind: SLO
metadata: {name: api-latency}
spec: {name: API latency, environment: production, service: api, sli: latency, latency_threshold_ms: 500, objective: 0.99, window_days: 7}
---
apiVersion: nochaos.io/v1
kind: Dashboard
metadata: {name: clash}
spec: {title: Checkout v2, panels: []}
`
	if code := alice.do("POST", "/api/config/apply", map[string]any{"format": "yaml", "document": bad}, &p); code != 400 || len(p.Errors) != 1 || p.Errors[0].Name != "clash" {
		t.Fatalf("clash: %d %+v", code, p)
	}
	var slos int
	_ = st.DB.QueryRow(ctx, `SELECT count(*) FROM slos WHERE tenant_id=$1`, tenant).Scan(&slos)
	if slos != 1 {
		t.Fatalf("a failed apply left %d SLOs behind", slos)
	}

	// Prune: a document with one new dashboard replaces the dashboards only.
	only := "apiVersion: nochaos.io/v1\nkind: Dashboard\nmetadata: {name: payments}\nspec: {title: Payments, panels: []}\n"
	if code := alice.do("POST", "/api/config/apply", map[string]any{"format": "yaml", "document": only, "prune": true}, &p); code != 200 ||
		p.Summary["create"] != 1 || p.Summary["delete"] != 1 {
		t.Fatalf("prune: %d %+v", code, p)
	}
	var dashboards, rules int
	_ = st.DB.QueryRow(ctx, `SELECT (SELECT count(*) FROM dashboards WHERE tenant_id=$1), (SELECT count(*) FROM alert_rules WHERE tenant_id=$1)`, tenant).Scan(&dashboards, &rules)
	if dashboards != 1 || rules != 2 {
		t.Fatalf("after prune: %d dashboards, %d rules", dashboards, rules)
	}

	// Every apply is in the audit log.
	var audited int
	_ = st.DB.QueryRow(ctx, `SELECT count(*) FROM audit_events WHERE tenant_id=$1 AND action='config.apply'`, tenant).Scan(&audited)
	if audited != 4 {
		t.Fatalf("config.apply audit rows: %d", audited)
	}

	// Mutations need JSON (csrf), and the schema lists every kind.
	req, _ := http.NewRequest("POST", ts.URL+"/api/config/apply", strings.NewReader(only))
	req.Header.Set("Content-Type", "application/yaml")
	if resp, err := http.DefaultClient.Do(req); err != nil || resp.StatusCode != http.StatusUnsupportedMediaType {
		t.Fatalf("non-JSON apply: %v %v", err, resp)
	}
	var schema struct {
		Kinds []map[string]any `json:"kinds"`
	}
	if code := alice.do("GET", "/api/config/schema", nil, &schema); code != 200 || len(schema.Kinds) != len(configKinds) {
		t.Fatalf("schema: %d %d", code, len(schema.Kinds))
	}
}
