package api

import (
	"strings"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/oql"
)

func TestDashboardValidate(t *testing.T) {
	d := Dashboard{Title: "  Ops  ", Tags: []string{" Prod ", "", "x"}, Panels: []Panel{
		{Source: "logs", Query: "count() FROM logs TIMESERIES"},
		{ID: "dup", Source: "metrics", Query: "up", Viz: "number", Width: 7},
		{ID: "dup", Source: "events", Query: "count() FROM events", Viz: "table"},
	}}
	if err := d.validate(features.AllOn()); err != nil {
		t.Fatal(err)
	}
	if d.Title != "Ops" || strings.Join(d.Tags, ",") != "prod,x" {
		t.Fatalf("cleaned: %q %v", d.Title, d.Tags)
	}
	p := d.Panels
	if p[0].Viz != "line" || p[0].Width != 1 || p[0].Title != "Panel 1" || p[0].ID == "" || p[1].Width != 1 || p[2].ID == "dup" {
		t.Fatalf("panel defaults: %+v", p)
	}
	for _, bad := range []Dashboard{
		{},
		{Title: "x", Panels: []Panel{{Source: "traces", Query: "x"}}},
		{Title: "x", Panels: []Panel{{Source: "logs", Query: "count() FROM events"}}},
		{Title: "x", Panels: []Panel{{Source: "logs", Query: "count( FROM logs"}}},
		{Title: "x", Panels: []Panel{{Source: "metrics", Query: ""}}},
		{Title: "x", Panels: []Panel{{Source: "metrics", Query: "up", Viz: "radar"}}},
		{Title: "x", Panels: []Panel{{Source: "metrics", Query: "up", Unit: "parsecs"}}},
	} {
		if err := bad.validate(features.AllOn()); err == nil {
			t.Errorf("accepted %+v", bad)
		}
	}
}

func TestShapeOQLTimeSeries(t *testing.T) {
	q, _ := oql.Parse("count() FROM logs BY level TIMESERIES 1m")
	now := float64(time.Now().Truncate(time.Minute).Unix())
	rows := []map[string]any{
		{"t": now - 60, "g0": "error", "a0": "3"},
		{"t": now - 120, "g0": "info", "a0": "10"},
		{"t": now - 60, "g0": "info", "a0": "12"},
		{"t": now, "g0": "", "a0": "1"},
	}
	r := shapeOQL(q, rows, time.Hour, "x")
	if r.Kind != "timeseries" || r.Step != 60 || len(r.Series) != 3 {
		t.Fatalf("shape: %+v", r)
	}
	if r.Series[0].Name != "info" || r.Series[2].Name != "(none)" {
		t.Fatalf("series ordered by volume: %v %v %v", r.Series[0].Name, r.Series[1].Name, r.Series[2].Name)
	}
	var sum float64
	for _, p := range r.Series[0].Points {
		sum += p[1]
	}
	if sum != 22 || len(r.Series[0].Points) < 60 {
		t.Fatalf("count series zero-filled over the range: sum %v points %d", sum, len(r.Series[0].Points))
	}
	two, _ := oql.Parse("sum(amount), avg(amount) AS ticket FROM events TIMESERIES")
	r = shapeOQL(two, []map[string]any{{"t": now, "a0": 5.0, "a1": 2.5}}, time.Hour, "")
	if len(r.Series) != 2 || r.Series[0].Name != "sum(amount)" || r.Series[1].Name != "ticket" {
		t.Fatalf("one series per aggregation: %+v", r.Series)
	}
}

func TestShapeOQLTable(t *testing.T) {
	q, _ := oql.Parse("sum(amount) AS revenue, count() FROM events BY country")
	r := shapeOQL(q, []map[string]any{{"g0": "US", "a0": 5.0, "a1": 1.0}, {"g0": "BR", "a0": 9.0, "a1": "2"}, {"g0": nil, "a0": "x", "a1": 1.0}}, time.Hour, "")
	if r.Kind != "table" || len(r.Columns) != 3 || r.Columns[1].Label != "revenue" || !r.Columns[1].Numeric || r.Columns[0].Numeric {
		t.Fatalf("columns: %+v", r.Columns)
	}
	if r.Rows[0]["g0"] != "BR" || r.Rows[0]["a1"] != 2.0 || r.Rows[2]["g0"] != "(none)" || r.Rows[2]["a0"] != nil {
		t.Fatalf("rows: %+v", r.Rows)
	}
}
