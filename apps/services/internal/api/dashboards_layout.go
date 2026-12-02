package api

import (
	"errors"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/oql"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

// Layout of native dashboards: a 24-column grid of panels grouped in
// sections (rows), panels with several queries and a formula, and display
// options (reducer, sparkline, legend, overrides). Every field is optional:
// a board saved before the grid (width 1, 2 or 3 only) loads, validates and
// gets its layout from packLegacy, the same packing the portal does.

const (
	gridColumns   = 24
	maxRows       = 20
	maxQueries    = 5
	maxOverrides  = 20
	maxThumbs     = 50
	maxGridY      = 2000
	minPanelH     = 2
	maxPanelH     = 40
	maxFormulaLen = 200
)

var (
	// palette are the color tokens of thresholds and series overrides.
	palette = map[string]bool{"ok": true, "warn": true, "crit": true, "info": true,
		"c1": true, "c2": true, "c3": true, "c4": true, "c5": true, "c6": true, "c7": true, "c8": true}
	panelReducers   = map[string]bool{"": true, "last": true, "avg": true, "max": true, "min": true, "sum": true, "first": true}
	panelBetter     = map[string]bool{"": true, "up": true, "down": true}
	panelColorModes = map[string]bool{"": true, "value": true, "background": true, "none": true}
	legendModes     = map[string]bool{"": true, "list": true, "table": true, "hidden": true}
	legendPlaces    = map[string]bool{"": true, "bottom": true, "right": true}
	legendValues    = map[string]bool{"last": true, "avg": true, "max": true, "min": true, "sum": true}
	crosshairModes  = map[string]bool{"": true, "off": true, "crosshair": true, "tooltip": true}
	refreshEvery    = map[string]bool{"": true, "off": true, "10s": true, "30s": true, "1m": true, "5m": true, "15m": true, "1h": true}
)

// PanelLayout is the place of a panel in its section: x and w in columns of
// a 24-column grid, y and h in rows of about 30 px.
type PanelLayout struct {
	X int `json:"x"`
	Y int `json:"y"`
	W int `json:"w"`
	H int `json:"h"`
}

// PanelQuery is one of the queries of a panel (A, B, ...), drawn as its own
// series unless hidden (e.g. only used by the formula).
type PanelQuery struct {
	Ref    string `json:"ref"`
	Query  string `json:"query"`
	Legend string `json:"legend,omitempty"`
	Hidden bool   `json:"hidden,omitempty"`
}

// PanelOptions are display options of a panel.
type PanelOptions struct {
	Reducer   string         `json:"reducer,omitempty"`    // value of a number: last | avg | max | min | sum | first
	Sparkline bool           `json:"sparkline,omitempty"`  // number: draw the series under the value
	Delta     bool           `json:"delta,omitempty"`      // number: change against the previous period
	Better    string         `json:"better,omitempty"`     // up | down: which direction of the delta is good
	ColorMode string         `json:"color_mode,omitempty"` // value | background | none
	Donut     bool           `json:"donut,omitempty"`      // pie drawn as a donut
	Points    bool           `json:"points,omitempty"`     // line: draw the points
	Stacked   bool           `json:"stacked,omitempty"`    // area and bar: stack the series
	Legend    *LegendOptions `json:"legend,omitempty"`
}

// LegendOptions is how the legend of a chart is drawn.
type LegendOptions struct {
	Mode      string   `json:"mode,omitempty"`      // list | table | hidden
	Placement string   `json:"placement,omitempty"` // bottom | right
	Values    []string `json:"values,omitempty"`    // last | avg | max | min | sum
}

// SeriesOverride renames or colors one series of a panel, by its name.
type SeriesOverride struct {
	Match string `json:"match"`
	Color string `json:"color,omitempty"` // a palette token
	Alias string `json:"alias,omitempty"`
}

// DashboardRow is a section of a dashboard: a header that can be collapsed,
// with the panels whose row is its id below it.
type DashboardRow struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Collapsed bool   `json:"collapsed,omitempty"`
}

// DashboardSettings are the defaults of a dashboard when it is opened.
type DashboardSettings struct {
	Crosshair string `json:"crosshair,omitempty"`  // off | crosshair | tooltip: shared between charts
	TimeRange string `json:"time_range,omitempty"` // a key of ranges, e.g. 24h
	Refresh   string `json:"refresh,omitempty"`    // off | 10s | 30s | 1m | 5m | 15m | 1h
}

// dashboardLayout is what the layout column stores.
type dashboardLayout struct {
	Rows     []DashboardRow     `json:"rows,omitempty"`
	Settings *DashboardSettings `json:"settings,omitempty"`
}

// validateRows cleans the sections and the settings of a dashboard; panels
// are checked after, so their row can be matched against the clean ids.
func (d *Dashboard) validateRows() error {
	if len(d.Rows) > maxRows {
		return fmt.Errorf("at most %d rows per dashboard", maxRows)
	}
	if len(d.Rows) == 0 {
		d.Rows = nil
	}
	seen := map[string]bool{}
	for i := range d.Rows {
		row := &d.Rows[i]
		row.ID = strings.TrimSpace(row.ID)
		if row.ID == "" || seen[row.ID] || len(row.ID) > 40 {
			row.ID = randomHex(6)
		}
		seen[row.ID] = true
		row.Title = strings.TrimSpace(row.Title)
		if row.Title == "" {
			row.Title = "Row"
		}
		if len(row.Title) > 120 {
			return fmt.Errorf("row %d: title is longer than 120 characters", i+1)
		}
	}
	if st := d.Settings; st != nil {
		if !crosshairModes[st.Crosshair] {
			return fmt.Errorf("settings: crosshair must be off, crosshair or tooltip, not %q", st.Crosshair)
		}
		if _, ok := ranges[st.TimeRange]; st.TimeRange != "" && !ok {
			return fmt.Errorf("settings: time_range must be one of 15m, 1h, 6h, 24h, 3d, 7d, 15d, 30d, not %q", st.TimeRange)
		}
		if !refreshEvery[st.Refresh] {
			return fmt.Errorf("settings: refresh must be off, 10s, 30s, 1m, 5m, 15m or 1h, not %q", st.Refresh)
		}
		if *st == (DashboardSettings{}) {
			d.Settings = nil
		}
	}
	return nil
}

// validateGrid clamps the layout of a panel and matches its row.
func (p *Panel) validateGrid(rows map[string]bool) {
	if !rows[p.Row] {
		p.Row = ""
	}
	l := p.Layout
	if l == nil {
		return
	}
	l.W = clampInt(l.W, 1, gridColumns)
	l.X = clampInt(l.X, 0, gridColumns-1)
	if l.X+l.W > gridColumns {
		l.X = gridColumns - l.W
	}
	l.H = clampInt(l.H, minPanelH, maxPanelH)
	l.Y = clampInt(l.Y, 0, maxGridY)
}

func clampInt(v, lo, hi int) int {
	return min(max(v, lo), hi)
}

// widthFromLayout is the legacy width an old client draws a panel with.
func widthFromLayout(w int) int {
	switch {
	case w >= 18:
		return 2
	case w <= 8:
		return 3
	}
	return 1
}

// validateExtras checks the fields of a panel added with the grid: queries,
// formula, decimals, unit suffix, no-value text, options and overrides.
// Queries are mirrored into Query and Legend first, so the checks of the
// single query apply to queries[0].
func (p *Panel) validateExtras() error {
	if len(p.Queries) > maxQueries {
		return fmt.Errorf("at most %d queries per panel", maxQueries)
	}
	if len(p.Queries) == 0 {
		p.Queries = nil
	}
	refs := map[string]bool{}
	for i := range p.Queries {
		q := &p.Queries[i]
		q.Ref = strings.TrimSpace(q.Ref)
		q.Query = strings.TrimSpace(q.Query)
		q.Legend = strings.TrimSpace(q.Legend)
		if len(q.Ref) != 1 || q.Ref[0] < 'A' || q.Ref[0] > 'Z' {
			return fmt.Errorf("query %d: ref must be one letter from A to Z", i+1)
		}
		if refs[q.Ref] {
			return fmt.Errorf("query %s is defined twice", q.Ref)
		}
		refs[q.Ref] = true
		if q.Query == "" || len(q.Query) > 4000 {
			return fmt.Errorf("query %s: a query is required (at most 4000 characters)", q.Ref)
		}
		if len(q.Legend) > 200 {
			return fmt.Errorf("query %s: legend is longer than 200 characters", q.Ref)
		}
	}
	if len(p.Queries) > 0 {
		p.Query, p.Legend = p.Queries[0].Query, p.Queries[0].Legend
	}
	p.Formula = strings.TrimSpace(p.Formula)
	p.FormulaLegend = strings.TrimSpace(p.FormulaLegend)
	if p.Formula != "" {
		if len(p.Queries) == 0 {
			return errors.New("a formula needs at least one query in queries")
		}
		if p.Viz == "list" || p.Viz == "funnel" || p.Viz == "text" {
			return fmt.Errorf("the %s visualization takes no formula", p.Viz)
		}
		if err := checkFormula(p.Formula, refs); err != nil {
			return err
		}
	}
	if len(p.FormulaLegend) > 120 {
		return errors.New("formula legend is longer than 120 characters")
	}
	if p.Decimals != nil && (*p.Decimals < 0 || *p.Decimals > 6) {
		return errors.New("decimals must be from 0 to 6")
	}
	p.UnitSuffix = strings.TrimSpace(p.UnitSuffix)
	if len(p.UnitSuffix) > 12 {
		return errors.New("unit suffix is longer than 12 characters")
	}
	p.NoValue = strings.TrimSpace(p.NoValue)
	if len(p.NoValue) > 40 {
		return errors.New("no-value text is longer than 40 characters")
	}
	if err := p.validateOptions(); err != nil {
		return err
	}
	return p.validateOverrides()
}

// checkFormula accepts arithmetic over the query refs: letters (each one a
// ref), digits, '.', + - * /, parentheses and spaces.
func checkFormula(f string, refs map[string]bool) error {
	if len(f) > maxFormulaLen {
		return fmt.Errorf("formula is longer than %d characters", maxFormulaLen)
	}
	depth := 0
	for _, c := range f {
		switch {
		case c >= 'A' && c <= 'Z':
			if !refs[string(c)] {
				return fmt.Errorf("formula: %c is not the ref of a query of this panel", c)
			}
		case c >= '0' && c <= '9', c == '.', c == '+', c == '-', c == '*', c == '/', c == ' ':
		case c == '(':
			depth++
		case c == ')':
			depth--
			if depth < 0 {
				return errors.New("formula: a ) closes nothing")
			}
		default:
			return fmt.Errorf("formula: %q is not allowed (use query refs A to Z, numbers, + - * / and parentheses)", c)
		}
	}
	if depth != 0 {
		return errors.New("formula: a ( is never closed")
	}
	return nil
}

func (p *Panel) validateOptions() error {
	o := p.Options
	if o == nil {
		return nil
	}
	if !panelReducers[o.Reducer] {
		return fmt.Errorf("options: reducer must be last, avg, max, min, sum or first, not %q", o.Reducer)
	}
	if !panelBetter[o.Better] {
		return fmt.Errorf("options: better must be up or down, not %q", o.Better)
	}
	if !panelColorModes[o.ColorMode] {
		return fmt.Errorf("options: color_mode must be value, background or none, not %q", o.ColorMode)
	}
	if l := o.Legend; l != nil {
		if !legendModes[l.Mode] {
			return fmt.Errorf("options: legend mode must be list, table or hidden, not %q", l.Mode)
		}
		if !legendPlaces[l.Placement] {
			return fmt.Errorf("options: legend placement must be bottom or right, not %q", l.Placement)
		}
		vals := []string{}
		seen := map[string]bool{}
		for _, v := range l.Values {
			if !legendValues[v] {
				return fmt.Errorf("options: legend values are last, avg, max, min or sum, not %q", v)
			}
			if !seen[v] {
				seen[v] = true
				vals = append(vals, v)
			}
		}
		if len(vals) > 5 {
			return errors.New("options: at most 5 legend values")
		}
		l.Values = vals
		if len(vals) == 0 {
			l.Values = nil
		}
		if l.Mode == "" && l.Placement == "" && l.Values == nil {
			o.Legend = nil
		}
	}
	if *o == (PanelOptions{}) {
		p.Options = nil
	}
	return nil
}

func (p *Panel) validateOverrides() error {
	if len(p.Overrides) > maxOverrides {
		return fmt.Errorf("at most %d series overrides", maxOverrides)
	}
	keep := []SeriesOverride{}
	for _, o := range p.Overrides {
		o.Match = strings.TrimSpace(o.Match)
		o.Alias = strings.TrimSpace(o.Alias)
		if o.Color == "" && o.Alias == "" {
			continue
		}
		if o.Match == "" || len(o.Match) > 200 {
			return errors.New("an override names its series (at most 200 characters)")
		}
		if o.Color != "" && !palette[o.Color] {
			return fmt.Errorf("override color must be ok, warn, crit, info or c1 to c8, not %q", o.Color)
		}
		if len(o.Alias) > 120 {
			return errors.New("override alias is longer than 120 characters")
		}
		keep = append(keep, o)
	}
	p.Overrides = keep
	if len(keep) == 0 {
		p.Overrides = nil
	}
	return nil
}

// checkMoreQueries parses queries[1:] of a logs, spans or events panel like
// its main query: the same source, analytics only with the module, and no
// funnel or rows query, which cannot be combined.
func (d *Dashboard) checkMoreQueries(p *Panel, analytics bool) error {
	if len(p.Queries) < 2 {
		return nil
	}
	for _, pq := range p.Queries {
		if p.Source == "metrics" {
			continue
		}
		q, err := oql.Parse(d.withDefaults(pq.Query))
		if err != nil {
			return fmt.Errorf("query %s: %w", pq.Ref, err)
		}
		if string(q.Source) != p.Source {
			return fmt.Errorf("query %s reads FROM %s but the panel source is %s", pq.Ref, q.Source, p.Source)
		}
		if q.Advanced() && !analytics {
			return fmt.Errorf("query %s: %s", pq.Ref, errAnalyticsOff)
		}
		if q.Funnel != nil || q.Rows() {
			return fmt.Errorf("query %s: a funnel() or a list of rows cannot be combined with more queries", pq.Ref)
		}
	}
	return nil
}

// defaultPanelH is the height a panel without layout gets, by visualization.
func defaultPanelH(viz string) int {
	switch viz {
	case "number":
		return 4
	case "gauge":
		return 6
	case "text":
		return 5
	}
	return 8
}

// legacyCols is the grid width of a legacy width: half, whole or a third.
func legacyCols(width int) int {
	switch width {
	case 2:
		return 24
	case 3:
		return 8
	}
	return 12
}

// packLegacy gives a layout to every panel without one, from its width, the
// way the portal packs an old board: per section (row) in order, items fill
// a line left to right, a line is as tall as its tallest item and every
// item of the line takes that height. Panels that already have a layout
// stay; legacy ones of the same section go below them.
func packLegacy(panels []Panel) {
	type section struct {
		base   int
		legacy []int
	}
	sections := map[string]*section{}
	order := []string{}
	for i := range panels {
		p := &panels[i]
		s := sections[p.Row]
		if s == nil {
			s = &section{}
			sections[p.Row] = s
			order = append(order, p.Row)
		}
		if p.Layout != nil {
			s.base = max(s.base, p.Layout.Y+p.Layout.H)
			continue
		}
		s.legacy = append(s.legacy, i)
	}
	for _, key := range order {
		s := sections[key]
		x, y, lineH := 0, s.base, 0
		var line []int
		flush := func() {
			for _, i := range line {
				panels[i].Layout.H = lineH
			}
		}
		for _, i := range s.legacy {
			w, h := legacyCols(panels[i].Width), defaultPanelH(panels[i].Viz)
			if x+w > gridColumns {
				flush()
				y += lineH
				x, lineH, line = 0, 0, nil
			}
			panels[i].Layout = &PanelLayout{X: x, Y: y, W: w, H: h}
			line = append(line, i)
			lineH = max(lineH, h)
			x += w
		}
		flush()
	}
}

// panelThumb is one rectangle of the mini map of a dashboard in the list.
type panelThumb struct {
	X   int    `json:"x"`
	Y   int    `json:"y"`
	W   int    `json:"w"`
	H   int    `json:"h"`
	Viz string `json:"viz"`
	Row string `json:"row,omitempty"`
}

// thumbs draws the first maxThumbs panels of a (packed) dashboard.
func thumbs(panels []Panel) []panelThumb {
	out := []panelThumb{}
	for _, p := range panels {
		if len(out) == maxThumbs {
			break
		}
		if p.Layout == nil {
			continue
		}
		out = append(out, panelThumb{X: p.Layout.X, Y: p.Layout.Y, W: p.Layout.W, H: p.Layout.H, Viz: p.Viz, Row: p.Row})
	}
	return out
}

// ---- absolute time windows -------------------------------------------------

// timeWindow is the window a query runs over: [At - Rng, At]. Abs is set
// when it came from from/to rather than a range key.
type timeWindow struct {
	At       time.Time
	Rng      time.Duration
	Abs      bool
	From, To int64
}

const (
	minWindow    = time.Minute
	maxWindow    = 30 * 24 * time.Hour
	windowFuture = 5 * time.Minute
)

// checkWindow validates an absolute window [from, to] (unix seconds).
func checkWindow(from, to int64, now time.Time, retention time.Duration) error {
	if to <= from {
		return errors.New("to must be after from")
	}
	span := time.Duration(to-from) * time.Second
	if span < minWindow {
		return errors.New("the window from..to must be at least 60 seconds")
	}
	if span > maxWindow {
		return errors.New("the window from..to must be at most 30 days")
	}
	if time.Unix(to, 0).After(now.Add(windowFuture)) {
		return errors.New("to is in the future")
	}
	if retention > 0 && time.Unix(from, 0).Before(now.Add(-retention)) {
		return fmt.Errorf("from is older than your plan retention (%d days)", int(retention/(24*time.Hour)))
	}
	return nil
}

// parseWindow checks optional from and to (unix seconds, nil when absent)
// against the plan retention, like parseRange does for a range key.
func (s *Server) parseWindow(r *http.Request, tenant string, from, to *int64) (timeWindow, error) {
	if from == nil && to == nil {
		return timeWindow{}, nil
	}
	if from == nil || to == nil {
		return timeWindow{}, errors.New("from and to go together (unix seconds)")
	}
	if err := checkWindow(*from, *to, time.Now(), s.retention(r, tenant)); err != nil {
		return timeWindow{}, err
	}
	return timeWindow{At: time.Unix(*to, 0), Rng: time.Duration(*to-*from) * time.Second, Abs: true, From: *from, To: *to}, nil
}

// retention is how far back the plan of the account lets a query read (0:
// unknown, not limited here).
func (s *Server) retention(r *http.Request, tenant string) time.Duration {
	if s.store == nil {
		return 0
	}
	if t, err := s.store.Tenant(r.Context(), tenant); err == nil {
		return time.Duration(s.quota(r.Context(), t).Retention(edition.Metrics)) * 24 * time.Hour
	}
	return 0
}

// unixParam reads an optional unix-seconds query parameter (fractions are
// dropped).
func unixParam(v string) (*int64, error) {
	if v == "" {
		return nil, nil
	}
	f, err := strconv.ParseFloat(v, 64)
	if err != nil || math.IsNaN(f) || math.IsInf(f, 0) || f < 0 {
		return nil, errors.New("from and to are unix seconds")
	}
	n := int64(math.Floor(f))
	return &n, nil
}

// queryWindow is parseWindow for the from and to query parameters.
func (s *Server) queryWindow(r *http.Request, tenant string) (timeWindow, error) {
	from, err := unixParam(r.URL.Query().Get("from"))
	if err != nil {
		return timeWindow{}, err
	}
	to, err := unixParam(r.URL.Query().Get("to"))
	if err != nil {
		return timeWindow{}, err
	}
	return s.parseWindow(r, tenant, from, to)
}

// bodyWindow is parseWindow for from and to JSON numbers.
func (s *Server) bodyWindow(r *http.Request, tenant string, fromF, toF *float64) (timeWindow, error) {
	from, err := unixField(fromF)
	if err != nil {
		return timeWindow{}, err
	}
	to, err := unixField(toF)
	if err != nil {
		return timeWindow{}, err
	}
	return s.parseWindow(r, tenant, from, to)
}

// unixField is unixParam for a JSON number.
func unixField(f *float64) (*int64, error) {
	if f == nil {
		return nil, nil
	}
	if math.IsNaN(*f) || math.IsInf(*f, 0) || *f < 0 {
		return nil, errors.New("from and to are unix seconds")
	}
	n := int64(math.Floor(*f))
	return &n, nil
}
