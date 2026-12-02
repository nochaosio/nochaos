package api

import (
	"context"
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/alerts"
	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/notify"
	"github.com/nochaosio/nochaos/apps/services/internal/probes"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

func allModules() features.Set {
	set := features.Set{}
	for _, m := range features.All {
		set[m] = true
	}
	return set
}

// fakeConfigEnv is a plan environment over in-memory resources.
func fakeConfigEnv(set features.Set, role string, stored map[string][]*configItem) *configEnv {
	e := &configEnv{ctx: context.Background(), s: &Server{}, sess: Session{TenantID: "t1", Username: "ana", Role: role}, set: set,
		items: map[string][]*configItem{}, desired: map[string]map[string]*configDesired{}, ids: map[string]map[string]string{},
		probeLimits: &probes.Limits{MaxProbes: 50, MinIntervalS: 30}}
	e.loadKind = func(k *configKind) ([]*configItem, error) {
		// Fresh copies: a plan must not see another plan's changes.
		var out []*configItem
		for _, it := range stored[k.Kind] {
			c := *it
			out = append(out, &c)
		}
		return out, nil
	}
	return e
}

// prepared returns the canonical spec of a resource, as stored after a
// create through the API.
func prepared(t *testing.T, e *configEnv, kind, name string, spec any) any {
	t.Helper()
	k := configKindOf(kind)
	raw, _ := json.Marshal(spec)
	d := &configDesired{Doc: configDoc{Index: 1, Kind: kind, Name: name, Spec: raw}, Kind: k}
	d.Spec = k.newSpec()
	if err := decodeSpec(raw, d.Spec); err != nil {
		t.Fatalf("%s %s: %v", kind, name, err)
	}
	if err := k.prepare(e, d); err != nil {
		t.Fatalf("%s %s: %v", kind, name, err)
	}
	return d.Spec
}

// sampleAccount is one resource of every kind, referencing each other.
func sampleAccount(t *testing.T) map[string][]*configItem {
	t.Helper()
	e := fakeConfigEnv(allModules(), store.RoleOwner, nil)
	// References resolve against what the account holds.
	e.items = map[string][]*configItem{
		"NotificationChannel": {{ID: "11111111-1111-4111-8111-111111111111", Name: "ops-slack"}},
		"SLO":                 {{ID: "0123456789abcdef", Name: "checkout-availability"}},
		"Probe":               {{ID: "22222222-2222-4222-8222-222222222222", Name: "home-page"}},
		"ProbeModule":         {{ID: "33333333-3333-4333-8333-333333333333", Name: "http_auth", Spec: &probeModuleSpec{Prober: probes.HTTP}}},
	}
	module := probes.Module{ID: "33333333-3333-4333-8333-333333333333", Name: "http_auth", Prober: probes.HTTP,
		Config: probes.Config{HTTP: &probes.HTTPConfig{BearerToken: "s3cret-token"}}}
	return map[string][]*configItem{
		"Dashboard": {{ID: "d1", Label: "Checkout overview", Spec: prepared(t, e, "Dashboard", "x", map[string]any{
			"title": "Checkout overview", "tags": []string{"Team"},
			"panels": []map[string]any{
				{"title": "Errors", "source": "logs", "query": "count() FROM logs WHERE level = 'error' TIMESERIES"},
				{"title": "Notes", "source": "text", "text": "# Runbook\nCall the on-call.\n"},
				{"title": "Latency", "source": "metrics", "query": `histogram_quantile(0.95, sum(rate(x_bucket[5m])) by (le))`, "unit": "s",
					"thresholds": []map[string]any{{"value": 2, "color": "crit"}, {"value": 1, "color": "warn"}}},
			}})}},
		"Notebook": {{ID: "n1", Label: "Incident 42", Spec: prepared(t, e, "Notebook", "x", map[string]any{
			"title": "Incident 42", "cells": []map[string]any{{"kind": "markdown", "text": "What happened"}, {"kind": "query", "source": "logs", "query": "count() FROM logs"}}})}},
		"SLO": {{ID: "0123456789abcdef", Label: "Checkout availability", Spec: prepared(t, e, "SLO", "x", map[string]any{
			"name": "Checkout availability", "environment": "production", "service": "checkout", "sli": "availability", "objective": 0.999, "window_days": 28})}},
		"NotificationChannel": {{ID: "11111111-1111-4111-8111-111111111111", Label: "Ops Slack", raw: "https://hooks.slack.com/services/T0/B0/xyz",
			Spec: &channelSpec{Kind: notify.Slack, Name: "Ops Slack", MinSeverity: "warning", Enabled: true}}},
		"ProbeModule": {{ID: module.ID, Name: "http_auth", Label: "http_auth", Stamped: true, Spec: moduleSpecOf(canonicalModule(module)), raw: module}},
		"Probe": {{ID: "22222222-2222-4222-8222-222222222222", Label: "Home page", Spec: prepared(t, e, "Probe", "x", map[string]any{
			"name": "Home page", "target": "https://example.com", "module": "http_2xx", "labels": map[string]string{"team": "web"}})}},
		"AlertRule": {
			{ID: "44444444-4444-4444-8444-444444444444", Label: "Checkout errors", Spec: prepared(t, e, "AlertRule", "x", map[string]any{
				"name": "Checkout errors", "kind": "apm", "config": map[string]any{"service": "checkout", "metric": "error_rate"},
				"op": ">", "threshold": 0.05, "window_s": 300, "severity": "critical", "channels": []string{"ops-slack"}})},
			{ID: "55555555-5555-4555-8555-555555555555", Label: "Home page down", Spec: prepared(t, e, "AlertRule", "x", map[string]any{
				"name": "Home page down", "kind": "probe", "config": map[string]any{"probe": "home-page", "metric": "failures"},
				"op": ">=", "threshold": 3, "window_s": 300, "severity": "warning", "notify_on": []string{"firing", "nodata"}})},
			{ID: "66666666-6666-4666-8666-666666666666", Label: "SLO burn", Spec: prepared(t, e, "AlertRule", "x", map[string]any{
				"name": "SLO burn", "kind": "slo", "config": map[string]any{"slo": "checkout-availability", "metric": "page"}, "severity": "critical"})},
		},
		"Heartbeat": {{ID: "77777777-7777-4777-8777-777777777777", Label: "Nightly backup", Spec: prepared(t, e, "Heartbeat", "x", map[string]any{
			"name": "Nightly backup", "slug": "nightly-backup", "window_s": 86400, "for_s": 600, "severity": "critical"})}},
	}
}

func TestParseConfigShapes(t *testing.T) {
	yamlDoc := `apiVersion: nochaos.io/v1
kind: Dashboard
metadata: {name: a}
spec: {title: A, panels: []}
---
apiVersion: nochaos.io/v1
kind: List
items:
  - apiVersion: nochaos.io/v1
    kind: SLO
    metadata: {name: b}
    spec: {name: B}
`
	docs, errs := parseConfig("yaml", yamlDoc)
	if len(errs) > 0 || len(docs) != 2 || docs[0].Kind != "Dashboard" || docs[1].Name != "b" || docs[1].Index != 2 {
		t.Fatalf("yaml: %+v %+v", docs, errs)
	}
	for _, js := range []string{
		`{"apiVersion":"nochaos.io/v1","kind":"Dashboard","metadata":{"name":"a"},"spec":{"title":"A"}}`,
		`{"items":[{"apiVersion":"nochaos.io/v1","kind":"Dashboard","metadata":{"name":"a"},"spec":{"title":"A"}}]}`,
		`[{"apiVersion":"nochaos.io/v1","kind":"Dashboard","metadata":{"name":"a"},"spec":{"title":"A"}}]`,
	} {
		for _, format := range []string{"json", ""} {
			docs, errs := parseConfig(format, js)
			if len(errs) > 0 || len(docs) != 1 || docs[0].Name != "a" {
				t.Fatalf("%s %q: %+v %+v", format, js, docs, errs)
			}
		}
	}
}

func TestParseConfigErrorsNameTheDocument(t *testing.T) {
	ok := "apiVersion: nochaos.io/v1\nkind: Dashboard\nmetadata: {name: a}\nspec: {title: A}\n"
	cases := []struct {
		doc, field, msg string
	}{
		{"apiVersion: v2\nkind: Dashboard\nmetadata: {name: b}\nspec: {}\n", "apiVersion", "must be nochaos.io/v1"},
		{"apiVersion: nochaos.io/v1\nkind: Gadget\nmetadata: {name: b}\nspec: {}\n", "kind", "unknown kind"},
		{"apiVersion: nochaos.io/v1\nkind: Dashboard\nmetadata: {name: Bad_Name}\nspec: {}\n", "metadata.name", "lowercase"},
		{"apiVersion: nochaos.io/v1\nkind: Dashboard\nmetadata: {name: b}\n", "spec", "required"},
		{"apiVersion: nochaos.io/v1\nkind: Dashboard\nmetadata: {name: a}\nspec: {title: A}\n", "metadata.name", "already used by document 1"},
		{"apiVersion: nochaos.io/v1\nkind: Dashboard\nmetdata: {name: b}\nspec: {}\n", "", `unknown field "metdata"`},
	}
	for _, c := range cases {
		_, errs := parseConfig("yaml", ok+"---\n"+c.doc)
		if len(errs) != 1 || errs[0].Document != 2 || errs[0].Field != c.field || !strings.Contains(errs[0].Message, c.msg) {
			t.Errorf("%q: %+v", c.doc, errs)
		}
	}
	if _, errs := parseConfig("yaml", "a: [unclosed"); len(errs) != 1 || !strings.Contains(errs[0].Message, "invalid YAML") {
		t.Errorf("bad yaml: %+v", errs)
	}
	if _, errs := parseConfig("json", `{"a":`); len(errs) != 1 || !strings.Contains(errs[0].Message, "invalid JSON") {
		t.Errorf("bad json: %+v", errs)
	}
	if _, errs := parseConfig("toml", ok); len(errs) != 1 {
		t.Errorf("unknown format accepted")
	}
	// AlertRule and Heartbeat share a table, hence names.
	two := "apiVersion: nochaos.io/v1\nkind: AlertRule\nmetadata: {name: x}\nspec: {}\n---\napiVersion: nochaos.io/v1\nkind: Heartbeat\nmetadata: {name: x}\nspec: {}\n"
	if _, errs := parseConfig("yaml", two); len(errs) != 1 || errs[0].Kind != "Heartbeat" {
		t.Errorf("shared namespace: %+v", errs)
	}
}

// TestConfigExportPlansUnchanged: what export writes, in either format,
// plans unchanged against the same account (the round trip of a
// GitOps workflow).
func TestConfigExportPlansUnchanged(t *testing.T) {
	stored := sampleAccount(t)
	for _, format := range []string{"yaml", "json"} {
		e := fakeConfigEnv(allModules(), store.RoleOwner, stored)
		if err := e.load(); err != nil {
			t.Fatal(err)
		}
		list := e.export(nil, "", "")
		if len(list) != 10 {
			t.Fatalf("exported %d resources", len(list))
		}
		text, err := renderConfig(format, list, false)
		if err != nil {
			t.Fatal(err)
		}
		if format == "json" && !strings.Contains(string(text), `"op": ">"`) {
			t.Errorf("json export escapes HTML characters:\n%s", text)
		}
		if strings.Contains(string(text), "s3cret-token") || strings.Contains(string(text), "hooks.slack.com") {
			t.Fatalf("%s export leaks a secret:\n%s", format, text)
		}
		res, errs, err := fakeConfigEnv(allModules(), store.RoleOwner, stored).plan(configRequest{Format: format, Document: string(text), Prune: true})
		if err != nil || len(errs) > 0 {
			t.Fatalf("%s plan: %v %+v\n%s", format, err, errs, text)
		}
		if res.Summary["unchanged"] != 10 || res.Summary["create"]+res.Summary["update"]+res.Summary["delete"] != 0 {
			t.Fatalf("%s round trip is not a no-op: %+v\n%s", format, res.Items, text)
		}
	}
	// One resource alone, as the "View as code" button asks for it.
	e := fakeConfigEnv(allModules(), store.RoleOwner, stored)
	_ = e.load()
	one := e.export(map[string]bool{"Dashboard": true}, "", "d1")
	text, _ := renderConfig("yaml", one, true)
	for _, want := range []string{"kind: Dashboard", "name: checkout-overview", "text: |", "- team"} {
		if !strings.Contains(string(text), want) {
			t.Errorf("single export lacks %q:\n%s", want, text)
		}
	}
	js, _ := renderConfig("json", one, true)
	if !strings.HasPrefix(string(js), `{`+"\n"+`  "apiVersion": "nochaos.io/v1",`) {
		t.Errorf("single json export:\n%s", js)
	}
}

func TestConfigPlanActionsAndDiff(t *testing.T) {
	stored := sampleAccount(t)
	doc := `apiVersion: nochaos.io/v1
kind: Dashboard
metadata: {name: checkout-overview}
spec:
  title: Checkout overview
  description: Edited in git
  panels:
    - {title: Errors, source: logs, query: "count() FROM logs WHERE level = 'error' TIMESERIES"}
---
apiVersion: nochaos.io/v1
kind: Dashboard
metadata: {name: payments}
spec:
  title: Payments
  panels: []
---
apiVersion: nochaos.io/v1
kind: NotificationChannel
metadata: {name: ops-slack}
spec: {kind: slack, name: Ops Slack, url: "https://hooks.slack.com/services/T0/B0/other", min_severity: warning}
`
	res, errs, err := fakeConfigEnv(allModules(), store.RoleAdmin, stored).plan(configRequest{Format: "yaml", Document: doc})
	if err != nil || len(errs) > 0 {
		t.Fatalf("%v %+v", err, errs)
	}
	got := map[string]configAction{}
	for _, a := range res.Items {
		got[a.Kind+"/"+a.Name] = a
	}
	upd := got["Dashboard/checkout-overview"]
	if upd.Action != "update" || upd.ID != "d1" {
		t.Fatalf("update: %+v", upd)
	}
	paths := map[string]bool{}
	for _, c := range upd.Changes {
		paths[c.Path] = true
	}
	for _, p := range []string{"description", "panels[1]", "panels[2]", "tags"} {
		if !paths[p] {
			t.Errorf("diff lacks %s: %+v", p, upd.Changes)
		}
	}
	if got["Dashboard/payments"].Action != "create" {
		t.Errorf("create: %+v", got["Dashboard/payments"])
	}
	ch := got["NotificationChannel/ops-slack"]
	if ch.Action != "update" || len(ch.Changes) != 1 || ch.Changes[0].Path != "url" || ch.Changes[0].To != "(new secret)" {
		t.Errorf("a new secret shows as changed, never its value: %+v", ch)
	}
	if res.Summary["delete"] != 0 {
		t.Errorf("deleted without prune: %+v", res.Summary)
	}

	// With prune, the other dashboards and channels go; kinds not in the document stay.
	res, _, _ = fakeConfigEnv(allModules(), store.RoleAdmin, stored).plan(configRequest{Format: "yaml", Document: doc, Prune: true, Kinds: []string{"Notebook"}})
	if res.Summary["delete"] != 1 || res.Items[len(res.Items)-1].Kind != "Notebook" {
		t.Errorf("prune: %+v", res.Items)
	}

	// A member cannot change channels (the REST API needs admin too).
	_, errs, _ = fakeConfigEnv(allModules(), store.RoleMember, stored).plan(configRequest{Format: "yaml", Document: doc})
	if len(errs) != 1 || errs[0].Kind != "NotificationChannel" || !strings.Contains(errs[0].Message, "admin") {
		t.Errorf("member changed a channel: %+v", errs)
	}
}

func TestConfigPlanValidationErrors(t *testing.T) {
	stored := sampleAccount(t)
	set := allModules()
	set[features.Synthetics] = false
	doc := `apiVersion: nochaos.io/v1
kind: Dashboard
metadata: {name: bad-panel}
spec:
  title: Bad
  panels: [{title: P, source: logs, query: "count( FROM logs"}]
---
apiVersion: nochaos.io/v1
kind: AlertRule
metadata: {name: typo}
spec: {name: T, kind: apm, thresold: 1}
---
apiVersion: nochaos.io/v1
kind: AlertRule
metadata: {name: no-channel}
spec: {name: N, kind: apm, config: {service: checkout, metric: error_rate}, op: ">", threshold: 1, window_s: 300, severity: info, channels: [nowhere]}
---
apiVersion: nochaos.io/v1
kind: Probe
metadata: {name: p}
spec: {name: P, target: example.com, module: http_2xx}
---
apiVersion: nochaos.io/v1
kind: NotificationChannel
metadata: {name: new-one}
spec: {kind: slack, name: New, url: "${secret:SLACK_URL}", min_severity: info}
---
apiVersion: nochaos.io/v1
kind: SLO
metadata: {name: s}
spec: {name: S, environment: production, service: api, sli: availability, objective: 2, window_days: 28}
---
apiVersion: nochaos.io/v1
kind: Heartbeat
metadata: {name: checkout-errors}
spec: {name: H, slug: h, window_s: 600, severity: info}
`
	_, errs, err := fakeConfigEnv(set, store.RoleOwner, stored).plan(configRequest{Format: "yaml", Document: doc})
	if err != nil {
		t.Fatal(err)
	}
	want := map[int]string{
		1: "panel \"P\"",
		2: `unknown field "thresold"`,
		3: `NotificationChannel "nowhere"`,
		4: "synthetics module is turned off",
		5: "placeholder",
		6: "objective",
		7: `used by the AlertRule "checkout-errors"`,
	}
	if len(errs) != len(want) {
		t.Fatalf("want %d errors, got %+v", len(want), errs)
	}
	for _, e := range errs {
		if !strings.Contains(e.Message, want[e.Document]) {
			t.Errorf("document %d: %q lacks %q", e.Document, e.Message, want[e.Document])
		}
		if e.Kind == "" || e.Name == "" {
			t.Errorf("document %d: error without kind/name: %+v", e.Document, e)
		}
	}
}

func TestConfigDerivedNamesAndRefs(t *testing.T) {
	stored := map[string][]*configItem{
		"Dashboard": {
			{ID: "a", Label: "API", Spec: &dashboardSpec{Title: "API", Panels: []Panel{}}},
			{ID: "b", Label: "Api!", Spec: &dashboardSpec{Title: "Api!", Panels: []Panel{}}},
			{ID: "c", Label: "Ação rápida", Name: "api", Stamped: true, Spec: &dashboardSpec{Title: "Ação rápida", Panels: []Panel{}}},
		},
	}
	e := fakeConfigEnv(allModules(), store.RoleOwner, stored)
	if err := e.load(); err != nil {
		t.Fatal(err)
	}
	names := map[string]string{}
	for _, it := range e.items["Dashboard"] {
		names[it.ID] = it.Name
	}
	// A stored name wins; derived ones avoid it.
	if names["c"] != "api" || names["a"] != "api-2" || names["b"] != "api-3" {
		t.Errorf("names: %v", names)
	}
	if slugify("Ação rápida / v2") != "acao-rapida-v2" || slugify("!!!") != "resource" {
		t.Errorf("slugify: %q %q", slugify("Ação rápida / v2"), slugify("!!!"))
	}
	// Probe rules reference probes by name, created in the same document.
	doc := `apiVersion: nochaos.io/v1
kind: AlertRule
metadata: {name: api-down}
spec: {name: API down, kind: probe, config: {probe: api-health, metric: failures}, op: ">=", threshold: 2, window_s: 120, severity: critical}
---
apiVersion: nochaos.io/v1
kind: Probe
metadata: {name: api-health}
spec: {name: API health, target: "https://api.example.com/health", module: http_2xx}
`
	res, errs, err := fakeConfigEnv(allModules(), store.RoleOwner, nil).plan(configRequest{Format: "yaml", Document: doc})
	if err != nil || len(errs) > 0 || res.Summary["create"] != 2 {
		t.Fatalf("%v %+v %+v", err, errs, res)
	}
	// Apply order: the probe before the rule that names it.
	if res.Items[0].Kind != "Probe" || res.Items[1].Kind != "AlertRule" {
		t.Errorf("order: %+v", res.Items)
	}
}

func TestConfigRuleDefaultsAreCanonical(t *testing.T) {
	e := fakeConfigEnv(allModules(), store.RoleOwner, nil)
	sp := prepared(t, e, "AlertRule", "r", map[string]any{"name": " R ", "kind": "logs", "config": map[string]any{"query": "error"},
		"op": ">", "threshold": 1, "window_s": 300, "severity": "info", "notify_on": []string{"firing"}}).(*alertRuleSpec)
	if sp.Name != "R" || sp.NotifyOn != nil || !sp.Enabled {
		t.Errorf("canonical rule: %+v", sp)
	}
	// A stored rule shows its defaults (ShowDefaults); the spec omits them.
	v := alerts.View{Rule: alerts.Rule{Name: "R", Kind: alerts.KindLogs, NotifyOn: []string{"firing"}, ChannelIDs: []string{}}}
	if got := ruleSpecOf(e, v); got.NotifyOn != nil || got.Channels != nil {
		t.Errorf("stored rule spec: %+v", got)
	}
}

func TestConfigSchemaCoversEveryKind(t *testing.T) {
	for _, k := range configKinds {
		sc := configSchema(k)
		props := sc["properties"].(map[string]any)["spec"].(map[string]any)["properties"].(map[string]any)
		if len(props) == 0 {
			t.Errorf("%s: empty spec schema", k.Kind)
		}
		for _, server := range []string{"id", "created_by", "updated_at", "status"} {
			if _, has := props[server]; has {
				t.Errorf("%s spec exposes the server field %s", k.Kind, server)
			}
		}
	}
	panels := jsonSchemaOf(reflect.TypeOf(dashboardSpec{}))["properties"].(map[string]any)["panels"].(map[string]any)
	if panels["type"] != "array" {
		t.Errorf("panels: %v", panels)
	}
}

func TestDiffValues(t *testing.T) {
	a := map[string]any{"title": "A", "tags": []any{"x"}, "gone": 1.0}
	b := map[string]any{"title": "B", "tags": []any{"x", "y"}, "new": true}
	ch := diffSpecs(a, b)
	want := []string{"gone", "new", "tags[1]", "title"}
	if len(ch) != len(want) {
		t.Fatalf("%+v", ch)
	}
	for i, p := range want {
		if ch[i].Path != p {
			t.Errorf("change %d: %s, want %s", i, ch[i].Path, p)
		}
	}
	if len(diffSpecs(a, a)) != 0 {
		t.Error("equal specs differ")
	}
}

// TestConfigDocsExample plans the example of docs/config-as-code.md, with
// its placeholders filled in, against an empty account.
func TestConfigDocsExample(t *testing.T) {
	md, err := os.ReadFile("../../../../docs/config-as-code.md")
	if err != nil {
		t.Fatal(err)
	}
	_, after, _ := strings.Cut(string(md), "### Examples")
	_, block, _ := strings.Cut(after, "```yaml\n")
	block, _, _ = strings.Cut(block, "```")
	block = strings.ReplaceAll(block, "${secret:NotificationChannel/ops-slack}", "https://hooks.slack.com/services/T0/B0/abc")
	block = strings.ReplaceAll(block, "${secret:ProbeModule/http_auth}", "a-token")
	res, errs, err := fakeConfigEnv(allModules(), store.RoleAdmin, nil).plan(configRequest{Format: "yaml", Document: block})
	if err != nil || len(errs) > 0 {
		t.Fatalf("%v %+v", err, errs)
	}
	if res.Summary["create"] != 10 {
		t.Fatalf("docs example: %+v", res.Summary)
	}
}

func TestConfigRoles(t *testing.T) {
	for path, want := range map[string]string{
		"GET /api/config/export": store.RoleViewer, "GET /api/config/schema": store.RoleViewer,
		"POST /api/config/plan": store.RoleMember, "POST /api/config/apply": store.RoleMember,
	} {
		method, p, _ := strings.Cut(path, " ")
		if got := requiredRole(method, p); got != want {
			t.Errorf("%s: %s, want %s", path, got, want)
		}
	}
}
