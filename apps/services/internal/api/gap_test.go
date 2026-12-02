package api

import (
	"fmt"
	"math"
	"strings"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/oql"
)

func onlyOff(off ...features.Module) features.Set {
	set := features.AllOn()
	for _, m := range off {
		set[m] = false
	}
	return set
}

func TestDashboardTemplatesValid(t *testing.T) {
	ids := map[string]bool{}
	for _, tp := range dashboardTemplates() {
		if ids[tp.ID] {
			t.Errorf("template id %s repeated", tp.ID)
		}
		ids[tp.ID] = true
		d := tp.Board
		if err := d.validate(features.AllOn()); err != nil {
			t.Errorf("%s: %v", tp.ID, err)
		}
		if len(d.Variables) == 0 {
			t.Errorf("%s: a template shows off variables", tp.ID)
		}
		for _, p := range d.Panels {
			if !strings.Contains(p.Query, "$") && tp.ID != "product-funnel" {
				t.Errorf("%s/%s: panel ignores the variables", tp.ID, p.ID)
			}
		}
	}
	// Without analytics, the funnel template is refused, the others are fine.
	for _, tp := range dashboardTemplates() {
		d := tp.Board
		err := d.validate(onlyOff(features.Analytics))
		if (tp.ID == "product-funnel") != (err != nil) {
			t.Errorf("%s without analytics: %v", tp.ID, err)
		}
	}
}

func TestVariablesValidation(t *testing.T) {
	good := Dashboard{Title: "x", Variables: []Variable{
		{Name: "$service", Kind: "query", Source: "logs", Query: "count() FROM logs BY service"},
		{Name: "region", Kind: "custom", Values: []string{" us ", "", "eu"}, Default: "us"},
		{Name: "svc", Kind: "query", Source: "metrics", Field: "service_name", Query: "count by (service_name) (up)"},
	}, Panels: []Panel{{Title: "a", Source: "logs", Query: "count() FROM logs WHERE service = '$service' AND region = '${region}'"}}}
	if err := good.validate(features.AllOn()); err != nil {
		t.Fatal(err)
	}
	if good.Variables[0].Name != "service" || len(good.Variables[1].Values) != 2 {
		t.Fatalf("cleaned: %+v", good.Variables)
	}
	if got := good.withDefaults("x = '$service' AND y = '$svc' AND z = '${region}'"); got != "x = 'x' AND y = 'x' AND z = 'us'" {
		t.Fatalf("defaults: %s", got)
	}
	for name, vars := range map[string][]Variable{
		"bad name":     {{Name: "a b", Kind: "custom", Values: []string{"1"}}},
		"twice":        {{Name: "a", Kind: "custom", Values: []string{"1"}}, {Name: "A", Kind: "custom", Values: []string{"1"}}},
		"no values":    {{Name: "a", Kind: "custom"}},
		"not grouped":  {{Name: "a", Kind: "query", Source: "logs", Query: "count() FROM logs"}},
		"wrong source": {{Name: "a", Kind: "query", Source: "events", Query: "count() FROM logs BY service"}},
		"no label":     {{Name: "a", Kind: "query", Source: "metrics", Query: "up"}},
		"kind":         {{Name: "a", Kind: "list"}},
	} {
		d := Dashboard{Title: "x", Variables: vars}
		if err := d.validate(features.AllOn()); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	// Module off: variables are dropped, not refused.
	off := Dashboard{Title: "x", Variables: []Variable{{Name: "a b"}}}
	if err := off.validate(onlyOff(features.Templates)); err != nil || len(off.Variables) != 0 {
		t.Fatalf("templates off: %v %+v", err, off.Variables)
	}
}

func TestAnalyticsPanelsNeedTheModule(t *testing.T) {
	d := Dashboard{Title: "x", Panels: []Panel{{Title: "p", Source: "logs", Query: "percentage(count(), WHERE level = 'error') FROM logs"}}}
	if err := d.validate(onlyOff(features.Analytics)); err == nil || !strings.Contains(err.Error(), "analytics module") {
		t.Fatalf("analytics off: %v", err)
	}
	if err := d.validate(features.AllOn()); err != nil {
		t.Fatal(err)
	}
	f := Dashboard{Title: "x", Panels: []Panel{{Title: "f", Source: "events", Viz: "line", Query: "funnel(u, WHERE type = 'a', WHERE type = 'b') FROM events"}}}
	if err := f.validate(features.AllOn()); err == nil {
		t.Fatal("a funnel query needs the funnel visualization")
	}
	f.Panels[0].Viz = "funnel"
	if err := f.validate(features.AllOn()); err != nil {
		t.Fatal(err)
	}
}

func TestShapeFunnel(t *testing.T) {
	q, _ := oql.Parse("funnel(u, WHERE type = 'a' AS 'Visit', WHERE type = 'b', WHERE type = 'c') FROM events")
	// 100 did only step 1, 30 reached step 2, 20 all three; 7 matched none in order.
	res := shapeFunnel(q, map[int]float64{0: 7, 1: 100, 2: 30, 3: 20}, "sql")
	want := [][3]float64{{150, 100, 100}, {50, 33.33, 33.33}, {20, 13.33, 40}}
	if res.Kind != "funnel" || len(res.Rows) != 3 || res.Rows[0]["step"] != "Visit" || res.Rows[1]["step"] != "Step 2" {
		t.Fatalf("rows: %+v", res.Rows)
	}
	for i, w := range want {
		r := res.Rows[i]
		if r["count"] != w[0] || r["of_first"] != w[1] || r["of_prev"] != w[2] {
			t.Errorf("step %d: %v, want %v", i+1, r, w)
		}
	}
	empty := shapeFunnel(q, map[int]float64{}, "sql")
	if empty.Rows[0]["of_first"] != nil || empty.Rows[0]["count"] != 0.0 {
		t.Fatalf("empty: %+v", empty.Rows[0])
	}
}

func TestMergeCompare(t *testing.T) {
	day := 24 * time.Hour
	cur := &oqlResult{Kind: "timeseries", Series: []Series{{Name: "count()", Points: [][2]float64{{1000, 5}}}}, Compiled: "a"}
	prev := &oqlResult{Kind: "timeseries", Series: []Series{{Name: "count()", Points: [][2]float64{{1000 - day.Seconds(), 3}}}}, Compiled: "b"}
	m := mergeCompare(cur, prev, day)
	if len(m.Series) != 2 || m.Series[1].Name != "count() (1 day ago)" || m.Series[1].Points[0] != [2]float64{1000, 3} {
		t.Fatalf("series: %+v", m.Series)
	}
	tc := &oqlResult{Kind: "table", Columns: []oqlColumn{{Key: "g0", Label: "country"}, {Key: "a0", Label: "revenue", Numeric: true}},
		Rows: []map[string]any{{"g0": "BR", "a0": 150.0}, {"g0": "US", "a0": 10.0}}}
	tp := &oqlResult{Kind: "table", Rows: []map[string]any{{"g0": "BR", "a0": 100.0}}}
	m = mergeCompare(tc, tp, 7*day)
	if len(m.Columns) != 4 || m.Columns[2].Label != "revenue (1 week ago)" {
		t.Fatalf("columns: %+v", m.Columns)
	}
	if m.Rows[0]["a0_prev"] != 100.0 || m.Rows[0]["a0_change"] != 50.0 || m.Rows[1]["a0_prev"] != nil {
		t.Fatalf("rows: %+v", m.Rows)
	}
	for d, want := range map[time.Duration]string{2 * time.Hour: "2 hours ago", 90 * time.Minute: "90 minutes ago", 14 * day: "2 weeks ago"} {
		if got := compareLabel(d); got != want {
			t.Errorf("%v: %s", d, got)
		}
	}
}

func TestFunnelQueryBuilder(t *testing.T) {
	q, err := funnelQuery("user_id", "country = 'BR'", [][2]string{{"Visit", "type = 'page.view'"}, {"It's bought", "type = 'checkout.completed'"}})
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := oql.Parse(q)
	if err != nil || parsed.Funnel == nil || parsed.Funnel.Steps[1].Name != "It's bought" || parsed.Where == nil {
		t.Fatalf("%s: %v %+v", q, err, parsed)
	}
	for _, bad := range [][2]string{{"x", "type = "}, {"x", ""}} {
		if _, err := funnelQuery("u", "", [][2]string{{"a", "type = 'a'"}, bad}); err == nil || !strings.Contains(err.Error(), "step 2") {
			t.Errorf("%v: %v", bad, err)
		}
	}
	if _, err := funnelQuery("u) FROM logs --", "", [][2]string{{"a", "a = 1"}, {"b", "b = 1"}}); err == nil {
		t.Error("field injection accepted")
	}
	if _, err := funnelQuery("u", "", [][2]string{{"a", "a = 1"}}); err == nil {
		t.Error("one step accepted")
	}
}

func TestIncidentPatch(t *testing.T) {
	str := func(s string) *string { return &s }
	inc := Incident{Severity: "sev3", Status: "investigating"}
	if _, err := (incidentPatch{Title: str("Checkout down"), Severity: str("sev1"), Commander: str("ana")}).apply(&inc); err != nil {
		t.Fatal(err)
	}
	inc.ID = "x"
	log, err := incidentPatch{Status: str("resolved"), Severity: str("sev2"), Commander: str(""), Services: &[]string{"a", "a", " b "}}.apply(&inc)
	if err != nil {
		t.Fatal(err)
	}
	got := fmt.Sprint(log)
	for _, want := range []string{"Status investigating to resolved", "Severity SEV1 to SEV2", "Commander removed", "Services: a, b"} {
		if !strings.Contains(got, want) {
			t.Errorf("timeline misses %q: %s", want, got)
		}
	}
	for _, bad := range []incidentPatch{{Title: str(" ")}, {Severity: str("p1")}, {Status: str("closed")}, {Summary: str(strings.Repeat("x", 5001))}} {
		if _, err := bad.apply(&inc); err == nil {
			t.Errorf("accepted %+v", bad)
		}
	}
}

func TestCatalogValidateAndScorecard(t *testing.T) {
	e := CatalogEntry{Service: "checkout", Team: " payments ", Tier: "tier1", RunbookURL: "https://wiki/run", Tags: []string{"a", "a", ""}}
	if err := e.validate(); err != nil || e.Team != "payments" || len(e.Tags) != 1 {
		t.Fatalf("%v %+v", err, e)
	}
	for _, bad := range []CatalogEntry{{Service: "x", Tier: "gold"}, {Service: "x", RunbookURL: "javascript:alert(1)"}, {Service: ""}, {Service: "x", Lifecycle: "beta"}} {
		if err := bad.validate(); err == nil {
			t.Errorf("accepted %+v", bad)
		}
	}
	checks, score := scorecard(e, true, false, true)
	if len(checks) != 9 || score != 55 { // owner, tier, runbook, telemetry, slo = 5 of 9
		t.Fatalf("score %d %+v", score, checks)
	}
}

func TestNotebookValidate(t *testing.T) {
	n := Notebook{Title: " Outage 11-20 ", Cells: []Cell{
		{Kind: "markdown", Text: "# What happened", Query: "dropped"},
		{Kind: "query", Source: "logs", Query: "count() FROM logs BY level TIMESERIES"},
		{ID: "dup", Kind: "query", Source: "metrics", Query: "up", Viz: "number"},
		{ID: "dup", Kind: "markdown", Text: "end"},
	}}
	if err := n.validate(features.AllOn()); err != nil {
		t.Fatal(err)
	}
	if n.Title != "Outage 11-20" || n.Range != "1h" || n.Cells[0].Query != "" || n.Cells[1].Viz != "line" || n.Cells[1].Title != "Panel 1" || n.Cells[2].ID == n.Cells[3].ID {
		t.Fatalf("cleaned: %+v", n)
	}
	for _, bad := range []Notebook{
		{Title: "x", Range: "2h"},
		{Title: "x", Cells: []Cell{{Kind: "chart"}}},
		{Title: "x", Cells: []Cell{{Kind: "query", Source: "logs", Query: "count( FROM logs"}}},
		{Title: ""},
	} {
		if err := bad.validate(features.AllOn()); err == nil {
			t.Errorf("accepted %+v", bad)
		}
	}
}

func TestJudgeAnomalies(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	mk := func(svc string, f func(i int) float64) promSample {
		smp := promSample{Metric: map[string]string{lService: svc}}
		n := int(anomalyBaseline / anomalyStep)
		for i := 0; i <= n; i++ {
			ts := float64(now.Add(-anomalyBaseline).Add(time.Duration(i) * anomalyStep).Unix())
			smp.Values = append(smp.Values, [2]any{ts, fmt.Sprint(f(i))})
		}
		return smp
	}
	n := int(anomalyBaseline / anomalyStep)
	res := map[string][]promSample{
		"errors": {
			mk("checkout", func(i int) float64 { return pick(i > n-3, 0.30, 0.01+0.002*math.Sin(float64(i))) }),
			mk("calm", func(i int) float64 { return 0.01 + 0.002*math.Sin(float64(i)) }),
		},
		"throughput": {mk("checkout", func(i int) float64 { return 10 + math.Sin(float64(i)) })},
	}
	learning := 0
	rows := judgeAnomalies(res, now, 3.5, &learning)
	if len(rows) != 3 || !rows[0].Verdict.Anomalous || rows[0].Service != "checkout" || rows[0].Signal != "errors" {
		t.Fatalf("rows: %+v", rows)
	}
	for _, r := range rows[1:] {
		if r.Verdict.Anomalous {
			t.Errorf("false positive: %+v", r)
		}
	}
	// A service that appeared 40 minutes ago is learning, not a spike.
	young := mk("new", func(i int) float64 { return 5 })
	young.Values = young.Values[len(young.Values)-8:]
	learning = 0
	if r := judgeAnomalies(map[string][]promSample{"throughput": {young}}, now, 3.5, &learning); len(r) != 0 || learning != 1 {
		t.Fatalf("young service: %+v learning %d", r, learning)
	}
	if len(rows[0].Points) == 0 || len(rows[0].Points) > 6*12+1 {
		t.Fatalf("chart points: %d", len(rows[0].Points))
	}
}

func pick(c bool, a, b float64) float64 {
	if c {
		return a
	}
	return b
}
