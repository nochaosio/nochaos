package api

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
)

// An old board (width only, no layout, no new field) loads, validates and
// gets the layouts the portal packs.
func TestOldBoardPackedLayouts(t *testing.T) {
	old := `{"title":"Old","rows":[{"id":"r1","title":"Section"}],"panels":[
		{"id":"a","source":"metrics","query":"up","viz":"number","width":3},
		{"id":"b","source":"metrics","query":"up","viz":"number","width":3},
		{"id":"c","source":"metrics","query":"up","viz":"number","width":3},
		{"id":"d","source":"metrics","query":"up","viz":"area","width":2},
		{"id":"e","source":"metrics","query":"up","viz":"table","width":1},
		{"id":"f","source":"text","viz":"text","text":"hi","width":1},
		{"id":"g","source":"metrics","query":"up","viz":"gauge","width":3},
		{"id":"h","source":"metrics","query":"up","viz":"number"},
		{"id":"s1","source":"metrics","query":"up","row":"r1","layout":{"x":0,"y":0,"w":24,"h":6}},
		{"id":"s2","source":"metrics","query":"up","row":"r1","width":1},
		{"id":"s3","source":"metrics","query":"up","row":"r1","width":1},
		{"id":"z","source":"metrics","query":"up","row":"gone","width":1}
	]}`
	var d Dashboard
	if err := json.Unmarshal([]byte(old), &d); err != nil {
		t.Fatal(err)
	}
	if err := d.validate(features.AllOn()); err != nil {
		t.Fatal(err)
	}
	want := map[string]PanelLayout{
		"a": {0, 0, 8, 4}, "b": {8, 0, 8, 4}, "c": {16, 0, 8, 4},
		"d": {0, 4, 24, 8},
		"e": {0, 12, 12, 8}, "f": {12, 12, 12, 8}, // text (5) takes the line height
		"g": {0, 20, 8, 6}, "h": {8, 20, 12, 6},
		"z":  {0, 26, 12, 8},                                           // unknown row: the top section, after its panels
		"s1": {0, 0, 24, 6}, "s2": {0, 6, 12, 8}, "s3": {12, 6, 12, 8}, // below the laid-out panel
	}
	widths := map[string]int{"a": 3, "d": 2, "e": 1, "h": 1, "s1": 2, "s2": 1}
	for _, p := range d.Panels {
		if p.Layout == nil || *p.Layout != want[p.ID] {
			t.Errorf("%s: layout %+v want %+v", p.ID, p.Layout, want[p.ID])
		}
		if w, ok := widths[p.ID]; ok && p.Width != w {
			t.Errorf("%s: width %d want %d", p.ID, p.Width, w)
		}
	}
	if d.Panels[11].Row != "" || d.Panels[9].Row != "r1" {
		t.Fatalf("rows: %q %q", d.Panels[11].Row, d.Panels[9].Row)
	}
	// Nothing new appears in an old panel but its layout.
	b, _ := json.Marshal(d.Panels[0])
	for _, k := range []string{"queries", "options", "overrides", "formula", "decimals", "unit_suffix", "no_value", "row"} {
		if strings.Contains(string(b), `"`+k+`"`) {
			t.Errorf("old panel gained %s: %s", k, b)
		}
	}
	// Packing again changes nothing (a second save is stable).
	before, _ := json.Marshal(d.Panels)
	if err := d.validate(features.AllOn()); err != nil {
		t.Fatal(err)
	}
	after, _ := json.Marshal(d.Panels)
	if string(before) != string(after) {
		t.Fatalf("not stable:\n%s\n%s", before, after)
	}
}

func TestPackLegacyPure(t *testing.T) {
	ps := []Panel{{Width: 1}, {Width: 1}, {Width: 1, Viz: "number"}, {Width: 3, Viz: "number"}, {Width: 3, Viz: "text"}, {Width: 3, Viz: "number"}}
	packLegacy(ps)
	want := []PanelLayout{{0, 0, 12, 8}, {12, 0, 12, 8}, {0, 8, 12, 4}, {12, 8, 8, 4}, {0, 12, 8, 5}, {8, 12, 8, 5}}
	for i, p := range ps {
		if *p.Layout != want[i] {
			t.Errorf("%d: %+v want %+v", i, *p.Layout, want[i])
		}
	}
	empty := []Panel{}
	packLegacy(empty)
}

func TestLayoutClampAndWidth(t *testing.T) {
	d := Dashboard{Title: "x", Panels: []Panel{
		{Source: "metrics", Query: "up", Width: 1, Layout: &PanelLayout{X: 30, Y: -5, W: 30, H: 1}},
		{Source: "metrics", Query: "up", Layout: &PanelLayout{X: 20, Y: 3000, W: 10, H: 99}},
		{Source: "metrics", Query: "up", Width: 2, Layout: &PanelLayout{X: 0, Y: 0, W: 6, H: 4}},
		{Source: "metrics", Query: "up", Width: 3, Layout: &PanelLayout{X: 0, Y: 0, W: 12, H: 4}},
		{Source: "metrics", Query: "up", Width: 3, Layout: &PanelLayout{X: 0, Y: 0, W: 18, H: 4}},
	}}
	if err := d.validate(features.AllOn()); err != nil {
		t.Fatal(err)
	}
	if l := *d.Panels[0].Layout; l != (PanelLayout{0, 0, 24, 2}) || d.Panels[0].Width != 2 {
		t.Errorf("clamped: %+v width %d", l, d.Panels[0].Width)
	}
	if l := *d.Panels[1].Layout; l != (PanelLayout{14, 2000, 10, 40}) || d.Panels[1].Width != 1 {
		t.Errorf("shifted: %+v width %d", l, d.Panels[1].Width)
	}
	if d.Panels[2].Width != 3 || d.Panels[3].Width != 1 || d.Panels[4].Width != 2 {
		t.Errorf("widths from layout: %d %d %d", d.Panels[2].Width, d.Panels[3].Width, d.Panels[4].Width)
	}
}

func TestPanelQueriesAndFormula(t *testing.T) {
	d := Dashboard{Title: "x", Panels: []Panel{
		{Source: "metrics", Query: "ignored", Legend: "old", Queries: []PanelQuery{
			{Ref: "A", Query: " sum(errors) ", Legend: "errors", Hidden: true}, {Ref: "B", Query: "sum(total)"}},
			Formula: "(A / B) * 100", FormulaLegend: "error %", Unit: "percent", Decimals: places(2)},
		{Source: "logs", Query: "count() FROM logs", Legend: "kept"},
		{Source: "events", Viz: "number", Queries: []PanelQuery{{Ref: "A", Query: "count() FROM events WHERE type = 'a'"}, {Ref: "C", Query: "count() FROM events"}}, Formula: "A/C"},
	}}
	if err := d.validate(features.AllOn()); err != nil {
		t.Fatal(err)
	}
	if p := d.Panels[0]; p.Query != "sum(errors)" || p.Legend != "errors" {
		t.Fatalf("mirrored queries[0]: %q %q", p.Query, p.Legend)
	}
	if p := d.Panels[1]; p.Queries != nil || p.Query != "count() FROM logs" || p.Legend != "kept" {
		t.Fatalf("a single query is not turned into queries: %+v", p)
	}
	q := func(ref, query string) PanelQuery { return PanelQuery{Ref: ref, Query: query} }
	six := []PanelQuery{q("A", "up"), q("B", "up"), q("C", "up"), q("D", "up"), q("E", "up"), q("F", "up")}
	for name, bad := range map[string]Panel{
		"too many queries":   {Source: "metrics", Queries: six},
		"duplicate ref":      {Source: "metrics", Queries: []PanelQuery{q("A", "up"), q("A", "up")}},
		"lowercase ref":      {Source: "metrics", Queries: []PanelQuery{q("a", "up")}},
		"two-letter ref":     {Source: "metrics", Queries: []PanelQuery{q("AB", "up")}},
		"empty query":        {Source: "metrics", Queries: []PanelQuery{q("A", "up"), q("B", " ")}},
		"long legend":        {Source: "metrics", Queries: []PanelQuery{{Ref: "A", Query: "up", Legend: strings.Repeat("x", 201)}}},
		"formula unknown":    {Source: "metrics", Queries: []PanelQuery{q("A", "up")}, Formula: "A / B"},
		"formula chars":      {Source: "metrics", Queries: []PanelQuery{q("A", "up")}, Formula: "A % 2"},
		"formula lowercase":  {Source: "metrics", Queries: []PanelQuery{q("A", "up")}, Formula: "a + 1"},
		"formula parens":     {Source: "metrics", Queries: []PanelQuery{q("A", "up")}, Formula: "(A + 1"},
		"formula close":      {Source: "metrics", Queries: []PanelQuery{q("A", "up")}, Formula: "A) + (1"},
		"formula long":       {Source: "metrics", Queries: []PanelQuery{q("A", "up")}, Formula: strings.Repeat("A+", 101)},
		"formula no queries": {Source: "metrics", Query: "up", Formula: "1"},
		"formula on list":    {Source: "logs", Viz: "list", Queries: []PanelQuery{q("A", "message FROM logs")}, Formula: "A"},
		"formula legend":     {Source: "metrics", Queries: []PanelQuery{q("A", "up")}, Formula: "A", FormulaLegend: strings.Repeat("x", 121)},
		"wrong source":       {Source: "logs", Queries: []PanelQuery{q("A", "count() FROM logs"), q("B", "count() FROM events")}},
		"bad oql":            {Source: "logs", Queries: []PanelQuery{q("A", "count() FROM logs"), q("B", "count( FROM logs")}},
		"rows combined":      {Source: "logs", Viz: "table", Queries: []PanelQuery{q("A", "message FROM logs"), q("B", "count() FROM logs")}},
		"rows second":        {Source: "logs", Viz: "table", Queries: []PanelQuery{q("A", "count() FROM logs"), q("B", "message FROM logs")}},
		"funnel combined":    {Source: "events", Viz: "funnel", Queries: []PanelQuery{q("A", "funnel(user_id, WHERE type = 'a', WHERE type = 'b') FROM events"), q("B", "count() FROM events")}},
	} {
		b := Dashboard{Title: "x", Panels: []Panel{bad}}
		if err := b.validate(features.AllOn()); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	// Analytics functions in another query need the module too.
	b := Dashboard{Title: "x", Panels: []Panel{{Source: "events", Queries: []PanelQuery{q("A", "count() FROM events"), q("B", "percentage(count(), WHERE type = 'x') FROM events")}}}}
	if err := b.validate(onlyOff(features.Analytics)); err == nil {
		t.Error("analytics in queries[1] accepted without the module")
	}
}

func TestPanelOptionsAndLook(t *testing.T) {
	d := Dashboard{Title: "x", Panels: []Panel{
		{Source: "metrics", Query: "up", Viz: "heatmap", Unit: "Bps", UnitSuffix: "  req ", NoValue: " none ",
			Options:    &PanelOptions{Reducer: "max", Better: "down", ColorMode: "background", Legend: &LegendOptions{Mode: "table", Placement: "right", Values: []string{"last", "max", "last"}}},
			Thresholds: []Threshold{{Value: 2, Color: "c8"}, {Value: 1, Color: "info"}},
			Overrides:  []SeriesOverride{{Match: "a", Color: "c1"}, {Match: "b"}, {Match: " c ", Alias: "C"}}},
		{Source: "metrics", Query: "up", Unit: "suffix", Options: &PanelOptions{Legend: &LegendOptions{}}},
	}}
	if err := d.validate(features.AllOn()); err != nil {
		t.Fatal(err)
	}
	p := d.Panels[0]
	if p.UnitSuffix != "req" || p.NoValue != "none" || strings.Join(p.Options.Legend.Values, ",") != "last,max" || len(p.Overrides) != 2 || p.Overrides[1].Match != "c" || p.Thresholds[0].Color != "info" {
		t.Fatalf("cleaned: %+v %+v", p, p.Options.Legend)
	}
	if d.Panels[1].Options != nil {
		t.Fatalf("empty options dropped: %+v", d.Panels[1].Options)
	}
	for _, u := range []string{"ns", "us", "bps", "Bps", "ops", "suffix"} {
		b := Dashboard{Title: "x", Panels: []Panel{{Source: "metrics", Query: "up", Unit: u}}}
		if err := b.validate(features.AllOn()); err != nil {
			t.Errorf("unit %s: %v", u, err)
		}
	}
	bad := map[string]Panel{
		"unit":          {Unit: "furlongs"},
		"viz":           {Viz: "radar"},
		"decimals":      {Decimals: places(7)},
		"neg decimals":  {Decimals: places(-1)},
		"suffix":        {UnitSuffix: strings.Repeat("x", 13)},
		"no value":      {NoValue: strings.Repeat("x", 41)},
		"reducer":       {Options: &PanelOptions{Reducer: "median"}},
		"better":        {Options: &PanelOptions{Better: "sideways"}},
		"color mode":    {Options: &PanelOptions{ColorMode: "rainbow"}},
		"legend mode":   {Options: &PanelOptions{Legend: &LegendOptions{Mode: "grid"}}},
		"legend place":  {Options: &PanelOptions{Legend: &LegendOptions{Placement: "top"}}},
		"legend value":  {Options: &PanelOptions{Legend: &LegendOptions{Values: []string{"p99"}}}},
		"threshold":     {Thresholds: []Threshold{{Value: 1, Color: "c9"}}},
		"override col":  {Overrides: []SeriesOverride{{Match: "a", Color: "purple"}}},
		"override name": {Overrides: []SeriesOverride{{Alias: "x"}}},
		"override long": {Overrides: []SeriesOverride{{Match: "a", Alias: strings.Repeat("x", 121)}}},
		"overrides":     {Overrides: make([]SeriesOverride, 21)},
	}
	for name, p := range bad {
		p.Source, p.Query = "metrics", "up"
		b := Dashboard{Title: "x", Panels: []Panel{p}}
		if err := b.validate(features.AllOn()); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestDashboardRowsAndSettings(t *testing.T) {
	d := Dashboard{Title: "x", Version: 9, Starred: true,
		Rows:     []DashboardRow{{ID: "a", Title: "  Traffic "}, {ID: "a"}, {ID: strings.Repeat("x", 41), Title: "t"}},
		Settings: &DashboardSettings{Crosshair: "tooltip", TimeRange: "24h", Refresh: "1m"},
		Panels:   []Panel{{Source: "metrics", Query: "up", Row: "a"}}}
	if err := d.validate(features.AllOn()); err != nil {
		t.Fatal(err)
	}
	if d.Rows[0].Title != "Traffic" || d.Rows[1].ID == "a" || d.Rows[1].Title != "Row" || len(d.Rows[2].ID) > 40 || d.Panels[0].Row != "a" {
		t.Fatalf("rows: %+v", d.Rows)
	}
	if d.Version != 0 || d.Starred {
		t.Fatal("read-only fields are ignored on input")
	}
	empty := Dashboard{Title: "x", Settings: &DashboardSettings{}}
	if err := empty.validate(features.AllOn()); err != nil || empty.Settings != nil {
		t.Fatalf("empty settings: %v %+v", err, empty.Settings)
	}
	tooMany := make([]DashboardRow, 21)
	for name, b := range map[string]Dashboard{
		"crosshair":  {Settings: &DashboardSettings{Crosshair: "laser"}},
		"refresh":    {Settings: &DashboardSettings{Refresh: "2s"}},
		"time range": {Settings: &DashboardSettings{TimeRange: "2h"}},
		"rows":       {Rows: tooMany},
		"row title":  {Rows: []DashboardRow{{Title: strings.Repeat("x", 121)}}},
		"panels":     {Panels: make([]Panel, maxPanels+1)},
	} {
		b.Title = "x"
		if err := b.validate(features.AllOn()); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	// 50 panels are fine.
	many := Dashboard{Title: "x"}
	for range maxPanels {
		many.Panels = append(many.Panels, Panel{Source: "metrics", Query: "up"})
	}
	if err := many.validate(features.AllOn()); err != nil {
		t.Fatal(err)
	}
	// The stored layout column round-trips rows and settings.
	var back Dashboard
	panels, _ := json.Marshal(d.Panels)
	if err := back.decode(panels, nil, d.layoutJSON()); err != nil || len(back.Rows) != 3 || back.Settings.Refresh != "1m" {
		t.Fatalf("decode: %v %+v", err, back)
	}
	if string((&Dashboard{}).layoutJSON()) != "{}" {
		t.Fatal("an old board stores {} as layout")
	}
}

func TestThumbs(t *testing.T) {
	ps := make([]Panel, 60)
	for i := range ps {
		ps[i] = Panel{Viz: "line", Width: 3}
	}
	packLegacy(ps)
	th := thumbs(ps)
	if len(th) != maxThumbs || th[1].X != 8 || th[3].Y != 8 || th[0].Viz != "line" {
		t.Fatalf("thumbs: %d %+v", len(th), th[:4])
	}
}

func TestCheckWindow(t *testing.T) {
	now := time.Unix(2_000_000_000, 0)
	n := now.Unix()
	day := int64(24 * 3600)
	ok := [][2]int64{{n - 3600, n}, {n - 60, n}, {n - 30*day, n}, {n - 600, n + 300}}
	for _, w := range ok {
		if err := checkWindow(w[0], w[1], now, 30*24*time.Hour); err != nil {
			t.Errorf("%v: %v", w, err)
		}
	}
	bad := [][2]int64{{n, n}, {n, n - 60}, {n - 59, n}, {n - 30*day - 1, n}, {n - 600, n + 301}}
	for _, w := range bad {
		if err := checkWindow(w[0], w[1], now, 30*24*time.Hour); err == nil {
			t.Errorf("%v accepted", w)
		}
	}
	if err := checkWindow(n-8*day, n-7*day, now, 7*24*time.Hour); err == nil {
		t.Error("older than the retention accepted")
	}
	if err := checkWindow(n-8*day, n-7*day, now, 0); err != nil {
		t.Errorf("no retention known: %v", err)
	}

	s := &Server{}
	r := httptest.NewRequest("GET", "/", nil)
	if w, err := s.parseWindow(r, "t", nil, nil); err != nil || w.Abs {
		t.Fatalf("absent: %+v %v", w, err)
	}
	from, to := time.Now().Add(-time.Hour).Unix(), time.Now().Unix()
	if _, err := s.parseWindow(r, "t", &from, nil); err == nil {
		t.Fatal("from without to accepted")
	}
	w, err := s.parseWindow(r, "t", &from, &to)
	if err != nil || !w.Abs || w.Rng != time.Hour || w.At.Unix() != to || w.From != from {
		t.Fatalf("window: %+v %v", w, err)
	}
	r = httptest.NewRequest("GET", "/?from=abc&to=1", nil)
	if _, err := s.queryWindow(r, "t"); err == nil {
		t.Fatal("bad from accepted")
	}
	r = httptest.NewRequest("GET", "/?from="+unixStr(from)+".7&to="+unixStr(to), nil)
	if w, err := s.queryWindow(r, "t"); err != nil || w.From != from {
		t.Fatalf("query params: %+v %v", w, err)
	}
	f, tt := float64(from), float64(to)
	if w, err := s.bodyWindow(r, "t", &f, &tt); err != nil || w.To != to {
		t.Fatalf("body: %+v %v", w, err)
	}
	neg := -1.0
	if _, err := s.bodyWindow(r, "t", &neg, &tt); err == nil {
		t.Fatal("negative from accepted")
	}
}

func unixStr(n int64) string { b, _ := json.Marshal(n); return string(b) }
