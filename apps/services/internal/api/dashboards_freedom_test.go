package api

import (
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/oql"
)

func TestShapeItemsTableAndSeries(t *testing.T) {
	q, err := oql.Parse("sum(amount) / count() AS ticket, count() FROM events BY country")
	if err != nil {
		t.Fatal(err)
	}
	r := shapeOQL(q, []map[string]any{{"g0": "US", "a0": 30.0, "a1": 3.0, "a2": 3.0}, {"g0": "BR", "a0": 90.0, "a1": "2", "a2": "2"}, {"g0": "AR", "a0": 5.0, "a1": 0.0, "a2": 0.0}}, time.Hour, "")
	if len(r.Columns) != 3 || r.Columns[1].Key != "m0" || r.Columns[1].Label != "ticket" || r.Columns[2].Label != "count()" {
		t.Fatalf("columns: %+v", r.Columns)
	}
	if r.Rows[0]["g0"] != "BR" || r.Rows[0]["m0"] != 45.0 || r.Rows[1]["m0"] != 10.0 || r.Rows[2]["m0"] != nil {
		t.Fatalf("rows sorted by the first column, division by zero empty: %+v", r.Rows)
	}

	rate, _ := oql.Parse("rate(count(), 1 minute) AS rpm FROM spans TIMESERIES 5m")
	now := float64(time.Now().Truncate(5 * time.Minute).Unix())
	r = shapeOQL(rate, []map[string]any{{"t": now, "a0": "600"}}, time.Hour, "")
	if r.Kind != "timeseries" || len(r.Series) != 1 || r.Series[0].Name != "rpm" || r.Series[0].Points[0][1] != 120 {
		t.Fatalf("rate series: %+v", r.Series)
	}
}

func TestShapeRows(t *testing.T) {
	q, _ := oql.Parse("* FROM spans")
	r := shapeOQL(q, []map[string]any{{
		"t": 1795373549.177, "resource_attr:service.name": "cart", "name": "GET /cart",
		"duration_ms": "12.3456", "status_code": "2", "trace_id": "abc",
	}}, time.Hour, "q")
	if r.Kind != "table" || r.Columns[0].Kind != "time" || r.Columns[3].Label != "duration (ms)" || !r.Columns[3].Numeric {
		t.Fatalf("columns: %+v", r.Columns)
	}
	row := r.Rows[0]
	if row["f0"] != "cart" || row["f1"] != "GET /cart" || row["f2"] != 12.346 || row["f3"] != "error" || row["f4"] != "abc" || row["time"] != "2026-11-22T18:52:29.177Z" {
		t.Fatalf("row: %+v", row)
	}
	ev, _ := oql.Parse("type, amount FROM events")
	r = shapeOQL(ev, []map[string]any{{"t": 1.0, "f0": "checkout.completed", "f1": nil}}, time.Hour, "")
	if r.Rows[0]["f0"] != "checkout.completed" || r.Rows[0]["f1"] != "" {
		t.Fatalf("events row: %+v", r.Rows[0])
	}
}

func TestDashboardValidateFreedom(t *testing.T) {
	lo, hi := 0.0, 100.0
	d := Dashboard{Title: "x", Panels: []Panel{
		{Source: "spans", Query: "p95(duration) FROM spans BY service", Viz: "pie", Width: 3},
		{Source: "spans", Query: "message, service FROM logs", Viz: "list"},
	}}
	if err := d.validate(features.AllOn()); err == nil {
		t.Fatal("a logs query in a spans panel must be refused")
	}
	d.Panels[1] = Panel{Source: "logs", Query: "message, service FROM logs WHERE level = 'error'", Viz: "list"}
	d.Panels = append(d.Panels,
		Panel{Source: "text", Viz: "text", Text: "## Runbook\nCall the on-call.", Query: "ignored"},
		Panel{Source: "metrics", Query: "up", Viz: "gauge", Min: &lo, Max: &hi, Thresholds: []Threshold{{Value: 90, Color: "crit"}, {Value: 70, Color: "warn"}}},
		Panel{Source: "events", Query: "sum(amount) / count() AS ticket FROM events TIMESERIES", Viz: "stacked"},
	)
	if err := d.validate(features.AllOn()); err != nil {
		t.Fatal(err)
	}
	if d.Panels[0].Width != 3 || d.Panels[2].Query != "" || d.Panels[3].Thresholds[0].Value != 70 {
		t.Fatalf("cleaned: %+v", d.Panels)
	}
	for _, bad := range []Panel{
		{Source: "text", Viz: "text"},
		{Source: "logs", Query: "count() FROM logs", Viz: "list"},
		{Source: "logs", Query: "message FROM logs", Viz: "line"},
		{Source: "metrics", Query: "up", Viz: "list"},
		{Source: "metrics", Query: "up", Thresholds: []Threshold{{Value: 1, Color: "purple"}}},
		{Source: "metrics", Query: "up", Min: &hi, Max: &lo},
	} {
		b := Dashboard{Title: "x", Panels: []Panel{bad}}
		if err := b.validate(features.AllOn()); err == nil {
			t.Errorf("accepted %+v", bad)
		}
	}
}
