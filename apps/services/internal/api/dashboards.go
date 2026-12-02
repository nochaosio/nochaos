package api

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
	"github.com/nochaosio/nochaos/apps/services/internal/envs"
	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/oql"
)

// Native dashboards (portal: Dashboards). A dashboard is a list of panels;
// each panel is a query over the account's metrics (PromQL, run by the portal
// through /api/query/metrics), logs or business events (the simple language
// of internal/oql, run here by POST /api/query/oql), drawn as a line, area,
// bar, number or table. dashboards_layout.go adds the grid, sections,
// several queries per panel and display options; dashboards_versions.go
// stars and the version history.

const (
	maxDashboards = 200
	maxPanels     = 50
	maxSeries     = 20
)

var (
	panelSources = map[string]bool{"metrics": true, "logs": true, "events": true, "spans": true, "text": true}
	panelViz     = map[string]bool{"line": true, "area": true, "bar": true, "number": true, "table": true, "funnel": true,
		"pie": true, "gauge": true, "list": true, "text": true, "stacked": true, "heatmap": true}
	panelUnits = map[string]bool{"": true, "short": true, "percent": true, "percentunit": true, "ms": true, "s": true, "bytes": true, "reqps": true, "currency": true,
		"ns": true, "us": true, "bps": true, "Bps": true, "ops": true, "suffix": true}
)

// Panel is one chart of a dashboard.
type Panel struct {
	ID     string `json:"id"`
	Title  string `json:"title"`
	Source string `json:"source"` // metrics | logs | spans | events | text
	Query  string `json:"query"`
	// Viz: line | area | stacked (bars over time) | bar | number | gauge |
	// pie | table | list (raw rows) | funnel | heatmap | text (markdown, no query).
	Viz string `json:"viz"`
	// Width is the legacy size (1 = half the row, 2 = the whole row, 3 = a
	// third), derived from Layout for old clients.
	Width  int    `json:"width"`
	Unit   string `json:"unit,omitempty"`   // display unit of the values
	Legend string `json:"legend,omitempty"` // PromQL legend format, e.g. {{service_name}}
	// Thresholds color numbers, gauges, tables and draw lines on charts:
	// from the highest value reached, a palette color.
	Thresholds []Threshold `json:"thresholds,omitempty"`
	Min        *float64    `json:"min,omitempty"` // gauge scale and chart axis
	Max        *float64    `json:"max,omitempty"`
	Text       string      `json:"text,omitempty"` // markdown of a text panel
	// Grid fields (dashboards_layout.go), all optional.
	Layout        *PanelLayout     `json:"layout,omitempty"`
	Row           string           `json:"row,omitempty"`     // id of a section of the dashboard, "" = the top one
	Queries       []PanelQuery     `json:"queries,omitempty"` // when set, Query and Legend mirror queries[0]
	Formula       string           `json:"formula,omitempty"` // e.g. A / B
	FormulaLegend string           `json:"formula_legend,omitempty"`
	Decimals      *int             `json:"decimals,omitempty"`
	UnitSuffix    string           `json:"unit_suffix,omitempty"` // unit suffix: the text after the value; currency: the symbol
	NoValue       string           `json:"no_value,omitempty"`    // shown when there is no data
	Options       *PanelOptions    `json:"options,omitempty"`
	Overrides     []SeriesOverride `json:"overrides,omitempty"`
}

// Threshold is one step of a panel's color scale.
type Threshold struct {
	Value float64 `json:"value"`
	Color string  `json:"color"` // a palette token: ok | warn | crit | info | c1..c8
}

// Dashboard is what the API stores and answers.
type Dashboard struct {
	ID          string     `json:"id"`
	Title       string     `json:"title"`
	Description string     `json:"description"`
	Tags        []string   `json:"tags"`
	Panels      []Panel    `json:"panels"`
	Variables   []Variable `json:"variables"` // module templates
	CreatedBy   string     `json:"created_by"`
	UpdatedAt   time.Time  `json:"updated_at"`
	// Sections and opening defaults, stored in the layout column.
	Rows     []DashboardRow     `json:"rows,omitempty"`
	Settings *DashboardSettings `json:"settings,omitempty"`
	// Read-only: ignored on input.
	CreatedAt time.Time `json:"created_at,omitzero"`
	Version   int       `json:"version,omitempty"`
	Starred   bool      `json:"starred"` // by the current user
}

// validate cleans a dashboard from the client and checks every panel query
// with the modules of the account (analytics functions, variables).
func (d *Dashboard) validate(set featureSet) error {
	d.CreatedAt, d.Version, d.Starred = time.Time{}, 0, false
	if err := d.validateVariables(set); err != nil {
		return err
	}
	if err := d.validateRows(); err != nil {
		return err
	}
	rowIDs := map[string]bool{"": true}
	for _, row := range d.Rows {
		rowIDs[row.ID] = true
	}
	d.Title = strings.TrimSpace(d.Title)
	d.Description = strings.TrimSpace(d.Description)
	if d.Title == "" || len(d.Title) > 120 {
		return errors.New("title is required (at most 120 characters)")
	}
	if len(d.Description) > 1000 {
		return errors.New("description is longer than 1000 characters")
	}
	tags := []string{}
	for _, t := range d.Tags {
		if t = strings.TrimSpace(strings.ToLower(t)); t != "" && len(t) <= 30 && len(tags) < 10 {
			tags = append(tags, t)
		}
	}
	d.Tags = tags
	if len(d.Panels) > maxPanels {
		return fmt.Errorf("at most %d panels per dashboard", maxPanels)
	}
	if d.Panels == nil {
		d.Panels = []Panel{}
	}
	seen := map[string]bool{}
	for i := range d.Panels {
		p := &d.Panels[i]
		p.Title = strings.TrimSpace(p.Title)
		p.Query = strings.TrimSpace(p.Query)
		if p.ID == "" || seen[p.ID] || len(p.ID) > 40 {
			p.ID = randomHex(6)
		}
		seen[p.ID] = true
		if p.Title == "" {
			p.Title = fmt.Sprintf("Panel %d", i+1)
		}
		if len(p.Title) > 120 {
			return fmt.Errorf("panel %d: title is longer than 120 characters", i+1)
		}
		if !panelSources[p.Source] {
			return fmt.Errorf("panel %q: source must be metrics, logs, spans, events or text", p.Title)
		}
		if p.Viz == "" {
			p.Viz = "line"
		}
		if p.Source == "text" || p.Viz == "text" {
			p.Source, p.Viz, p.Query, p.Queries = "text", "text", "", nil
		}
		if !panelViz[p.Viz] {
			return fmt.Errorf("panel %q: visualization must be line, area, stacked, bar, number, gauge, pie, table, list, funnel, heatmap or text", p.Title)
		}
		if p.Width < 1 || p.Width > 3 {
			p.Width = 1
		}
		p.validateGrid(rowIDs)
		if p.Layout != nil {
			p.Width = widthFromLayout(p.Layout.W)
		}
		if err := p.validateExtras(); err != nil {
			return fmt.Errorf("panel %q: %w", p.Title, err)
		}
		if !panelUnits[p.Unit] {
			return fmt.Errorf("panel %q: unknown unit %q", p.Title, p.Unit)
		}
		if len(p.Legend) > 200 {
			return fmt.Errorf("panel %q: legend is longer than 200 characters", p.Title)
		}
		if err := p.validateLook(); err != nil {
			return fmt.Errorf("panel %q: %w", p.Title, err)
		}
		if p.Viz == "text" {
			p.Text = strings.TrimSpace(p.Text)
			if p.Text == "" || len(p.Text) > 8000 {
				return fmt.Errorf("panel %q: a text panel needs its text (at most 8000 characters)", p.Title)
			}
			continue
		}
		p.Text = ""
		if p.Query == "" || len(p.Query) > 4000 {
			return fmt.Errorf("panel %q: a query is required (at most 4000 characters)", p.Title)
		}
		if p.Viz == "funnel" && (p.Source != "events" || !set.On(features.Analytics)) {
			return fmt.Errorf("panel %q: the funnel visualization reads events and needs the analytics module", p.Title)
		}
		if p.Viz == "list" && p.Source == "metrics" {
			return fmt.Errorf("panel %q: the list visualization shows rows of logs, spans or events", p.Title)
		}
		if p.Source != "metrics" {
			q, err := oql.Parse(d.withDefaults(p.Query))
			if err != nil {
				return fmt.Errorf("panel %q: %w", p.Title, err)
			}
			if string(q.Source) != p.Source {
				return fmt.Errorf("panel %q: the query reads FROM %s but the panel source is %s", p.Title, q.Source, p.Source)
			}
			if q.Advanced() && !set.On(features.Analytics) {
				return fmt.Errorf("panel %q: %s", p.Title, errAnalyticsOff)
			}
			if (q.Funnel != nil) != (p.Viz == "funnel") {
				return fmt.Errorf("panel %q: a funnel() query goes with the funnel visualization, and only it", p.Title)
			}
			if q.Rows() && p.Viz != "list" && p.Viz != "table" {
				return fmt.Errorf("panel %q: a list of rows (fields instead of aggregations) goes with the list or table visualization", p.Title)
			}
			if p.Viz == "list" && !q.Rows() {
				return fmt.Errorf("panel %q: the list visualization needs a list of rows, e.g. message, service FROM logs", p.Title)
			}
		}
		if err := d.checkMoreQueries(p, set.On(features.Analytics)); err != nil {
			return fmt.Errorf("panel %q: %w", p.Title, err)
		}
	}
	// A save by this API always stores layouts: old boards get them from
	// their widths.
	packLegacy(d.Panels)
	return nil
}

// validateLook checks thresholds and the scale of a panel.
func (p *Panel) validateLook() error {
	if len(p.Thresholds) > 5 {
		return errors.New("at most 5 thresholds")
	}
	for _, t := range p.Thresholds {
		if !palette[t.Color] {
			return fmt.Errorf("threshold color must be ok, warn, crit, info or c1 to c8, not %q", t.Color)
		}
		if math.IsNaN(t.Value) || math.IsInf(t.Value, 0) {
			return errors.New("a threshold needs a number")
		}
	}
	sort.SliceStable(p.Thresholds, func(i, j int) bool { return p.Thresholds[i].Value < p.Thresholds[j].Value })
	if p.Min != nil && p.Max != nil && *p.Min >= *p.Max {
		return errors.New("min must be lower than max")
	}
	return nil
}

// ---- query --------------------------------------------------------------------

// oqlResult is the shape every logs and events query answers with.
type oqlResult struct {
	Kind     string           `json:"kind"` // timeseries | table
	Step     int              `json:"step_seconds,omitempty"`
	Columns  []oqlColumn      `json:"columns"`
	Series   []Series         `json:"series"`
	Rows     []map[string]any `json:"rows"`
	Compiled string           `json:"compiled"`
	Elapsed  int64            `json:"elapsed_ms"`
	From     int64            `json:"from,omitempty"` // the absolute window, when one was asked
	To       int64            `json:"to,omitempty"`
}

type oqlColumn struct {
	Key     string `json:"key"`
	Label   string `json:"label"`
	Numeric bool   `json:"numeric"`
	Kind    string `json:"kind,omitempty"` // time: an RFC 3339 timestamp
}

// oqlQuery answers POST /api/query/oql {query, range, env, from, to}:
// from and to (unix seconds, both or neither) replace the range with an
// absolute window and are echoed in the answer. env is one environment or a
// comma-separated list of them ("" for all).
func (s *Server) oqlQuery(w http.ResponseWriter, r *http.Request, sess Session) {
	var req struct {
		Query string   `json:"query"`
		Range string   `json:"range"`
		Env   string   `json:"env"`
		From  *float64 `json:"from"`
		To    *float64 `json:"to"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	win, err := s.bodyWindow(r, sess.TenantID, req.From, req.To)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if !win.Abs {
		// Same range rules as every GET query (plan retention included).
		r.URL.RawQuery = url.Values{"range": {req.Range}}.Encode()
		if req.Range == "" {
			r.URL.RawQuery = ""
		}
		_, rng, err := s.parseRange(r, sess.TenantID)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		win = timeWindow{At: time.Now(), Rng: rng}
	}
	rng := win.Rng
	envList, err := envs.Parse(req.Env)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	q, err := oql.Parse(req.Query)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if q.Advanced() && !s.moduleOn(r.Context(), sess, features.Analytics) {
		writeError(w, http.StatusBadRequest, errAnalyticsOff)
		return
	}
	if mod := oqlModule(q.Source); !s.moduleOn(r.Context(), sess, mod) {
		writeError(w, http.StatusBadRequest, "the "+string(mod)+" module is off for this account")
		return
	}
	start := time.Now()
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	var base time.Duration
	if win.Abs {
		base = max(time.Since(win.At), 0)
	}
	res, err := s.runOQLAt(ctx, sess.TenantID, q, rng, envList, base)
	if err != nil {
		if errors.Is(err, errQueryTimeout) || errors.Is(err, context.DeadlineExceeded) {
			writeError(w, http.StatusUnprocessableEntity, "the query took longer than 10 s: narrow it with WHERE or a shorter range")
			return
		}
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res.Elapsed = time.Since(start).Milliseconds()
	if win.Abs {
		res.From, res.To = win.From, win.To
	}
	writeJSON(w, http.StatusOK, res)
}

// oqlModule is the module whose store a query reads: logs, events, or apm
// for spans (the traces store).
func oqlModule(src oql.Source) features.Module {
	switch src {
	case oql.Events:
		return features.Events
	case oql.Spans:
		return features.APM
	}
	return features.Logs
}

// runOQL runs a parsed query: funnels, COMPARE WITH (the query twice) or a
// plain logs or events query.
func (s *Server) runOQL(ctx context.Context, tenant string, q *oql.Query, rng time.Duration, env []string) (*oqlResult, error) {
	return s.runOQLAt(ctx, tenant, q, rng, env, 0)
}

// runOQLAt is runOQL over the range ending base before now (an absolute
// window of the portal: zoom, previous period).
func (s *Server) runOQLAt(ctx context.Context, tenant string, q *oql.Query, rng time.Duration, env []string, base time.Duration) (*oqlResult, error) {
	if q.Funnel != nil {
		return s.runFunnelOQL(ctx, tenant, q, rng, env, base)
	}
	run := func(offset time.Duration) (*oqlResult, error) {
		offset += base
		switch q.Source {
		case oql.Logs:
			return s.runLogsOQL(ctx, tenant, backends.Logs.Name, q, rng, env, offset)
		case oql.Spans:
			return s.runLogsOQL(ctx, tenant, backends.Traces.Name, q, rng, env, offset)
		}
		return s.runEventsOQL(ctx, tenant, q, rng, env, offset)
	}
	if q.Compare == 0 {
		return run(0)
	}
	var cur, prev *oqlResult
	var errCur, errPrev error
	done := make(chan struct{})
	go func() { prev, errPrev = run(q.Compare); close(done) }()
	cur, errCur = run(0)
	<-done
	if errCur != nil {
		return nil, errCur
	}
	if errPrev != nil {
		return nil, errPrev
	}
	return mergeCompare(cur, prev, q.Compare), nil
}

// runLogsOQL runs a logs query on VictoriaLogs, or a spans query on
// VictoriaTraces (component traces), which answers the same LogsQL.
func (s *Server) runLogsOQL(ctx context.Context, tenant, component string, q *oql.Query, rng time.Duration, env []string, offset time.Duration) (*oqlResult, error) {
	lq, err := q.Logs(rng, env)
	if err != nil {
		return nil, err
	}
	now := time.Now().Add(-offset)
	params := url.Values{"query": {lq}, "limit": {"20000"}, "start": {now.Add(-rng).Format(time.RFC3339)}, "end": {now.Format(time.RFC3339)}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.backendURL(component, tenant)+"/select/logsql/query?"+params.Encode(), nil)
	if err != nil {
		return nil, err
	}
	what := "logs"
	if q.Source == oql.Spans {
		what = "spans"
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%s store unreachable: %w", what, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 2000))
		return nil, fmt.Errorf("%s query failed: %s", what, strings.TrimSpace(string(msg)))
	}
	var rows []map[string]any
	sc := bufio.NewScanner(io.LimitReader(resp.Body, logsMaxBytes))
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() && len(rows) < 20000 {
		var row map[string]any
		if json.Unmarshal(sc.Bytes(), &row) == nil {
			// Logs answer time buckets as RFC 3339 under _time.
			if ts, ok := row["_time"].(string); ok {
				if t, err := time.Parse(time.RFC3339Nano, ts); err == nil {
					row["t"] = float64(t.Unix())
				}
			}
			rows = append(rows, row)
		}
	}
	return shapeOQLAt(q, rows, rng, lq, now), nil
}

func (s *Server) runEventsOQL(ctx context.Context, tenant string, q *oql.Query, rng time.Duration, env []string, offset time.Duration) (*oqlResult, error) {
	sql, params, err := q.EventsAt(rng, env, offset)
	if err != nil {
		return nil, err
	}
	res, err := s.clickhouse(ctx, tenant, sql, params, 20000)
	if err != nil {
		return nil, err
	}
	rows := make([]map[string]any, 0, len(res.Data))
	for _, d := range res.Data {
		row := map[string]any{}
		for k, raw := range d {
			var v any
			_ = json.Unmarshal(raw, &v)
			row[k] = v
		}
		rows = append(rows, row)
	}
	return shapeOQLAt(q, rows, rng, sql, time.Now().Add(-offset)), nil
}

// num reads a value the stores answer as number or text; NaN when neither.
func num(v any) float64 {
	switch x := v.(type) {
	case float64:
		return x
	case string:
		if f, err := strconv.ParseFloat(x, 64); err == nil {
			return f
		}
	}
	return math.NaN()
}

// shapeOQL turns store rows (t, g0.., a0..) into series or a table.
func shapeOQL(q *oql.Query, rows []map[string]any, rng time.Duration, compiled string) *oqlResult {
	return shapeOQLAt(q, rows, rng, compiled, time.Now())
}

// valueCol is one numeric column of an answer: an aggregation, or an item
// computed from the aggregations (arithmetic, rate()).
type valueCol struct {
	key   string
	label string
	count bool // plain count(): empty buckets are 0
	value func(row map[string]any, bucket time.Duration) float64
}

// valueCols are the numeric columns of a query in SELECT order.
func valueCols(q *oql.Query) []valueCol {
	leaf := func(row map[string]any) func(int) float64 {
		return func(i int) float64 { return num(row["a"+strconv.Itoa(i)]) }
	}
	if q.Items == nil {
		cols := make([]valueCol, len(q.Aggs))
		for i, a := range q.Aggs {
			key := "a" + strconv.Itoa(i)
			cols[i] = valueCol{key: key, label: a.Label(), count: a.Fn == "count" && a.Cond == nil,
				value: func(row map[string]any, _ time.Duration) float64 { return num(row[key]) }}
		}
		return cols
	}
	cols := make([]valueCol, len(q.Items))
	for i, it := range q.Items {
		expr := it.Expr
		cols[i] = valueCol{key: "m" + strconv.Itoa(i), label: it.Label, count: it.Count,
			value: func(row map[string]any, bucket time.Duration) float64 { return expr.Eval(leaf(row), bucket) }}
	}
	return cols
}

// shapeOQLAt is shapeOQL for a range ending at end (COMPARE WITH shifts it).
func shapeOQLAt(q *oql.Query, rows []map[string]any, rng time.Duration, compiled string, end time.Time) *oqlResult {
	if q.Rows() {
		return shapeRows(q, rows, compiled)
	}
	out := &oqlResult{Compiled: compiled, Series: []Series{}, Rows: []map[string]any{}}
	for i, f := range q.By {
		out.Columns = append(out.Columns, oqlColumn{Key: "g" + strconv.Itoa(i), Label: f})
	}
	cols := valueCols(q)
	for _, c := range cols {
		out.Columns = append(out.Columns, oqlColumn{Key: c.key, Label: c.label, Numeric: true})
	}
	group := func(row map[string]any) string {
		parts := make([]string, len(q.By))
		for i := range q.By {
			v := fmt.Sprint(row["g"+strconv.Itoa(i)])
			if v == "" || v == "<nil>" {
				v = "(none)"
			}
			parts[i] = v
		}
		return strings.Join(parts, " / ")
	}
	if !q.TimeSeries {
		out.Kind = "table"
		for _, row := range rows {
			clean := map[string]any{}
			for i := range q.By {
				k := "g" + strconv.Itoa(i)
				clean[k] = fmt.Sprint(row[k])
				if row[k] == nil || clean[k] == "" {
					clean[k] = "(none)"
				}
			}
			for _, c := range cols {
				if v := c.value(row, rng); !math.IsNaN(v) && !math.IsInf(v, 0) {
					clean[c.key] = v
				} else {
					clean[c.key] = nil
				}
			}
			out.Rows = append(out.Rows, clean)
		}
		if len(q.By) > 0 && len(cols) > 0 {
			first := cols[0].key
			sort.SliceStable(out.Rows, func(i, j int) bool {
				a, _ := out.Rows[i][first].(float64)
				b, _ := out.Rows[j][first].(float64)
				return a > b
			})
		}
		return out
	}
	out.Kind = "timeseries"
	step := q.StepFor(rng)
	out.Step = int(step.Seconds())
	type key struct {
		group string
		col   int
	}
	pts := map[key]map[float64]float64{}
	totals := map[key]float64{}
	for _, row := range rows {
		t := num(row["t"])
		if math.IsNaN(t) {
			continue
		}
		g := group(row)
		for i, c := range cols {
			v := c.value(row, step)
			if math.IsNaN(v) || math.IsInf(v, 0) {
				continue
			}
			k := key{g, i}
			if pts[k] == nil {
				pts[k] = map[float64]float64{}
			}
			pts[k][t] = v
			totals[k] += math.Abs(v)
		}
	}
	keys := make([]key, 0, len(pts))
	for k := range pts {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		if totals[keys[i]] != totals[keys[j]] {
			return totals[keys[i]] > totals[keys[j]]
		}
		if keys[i].group != keys[j].group {
			return keys[i].group < keys[j].group
		}
		return keys[i].col < keys[j].col
	})
	if len(keys) > maxSeries {
		keys = keys[:maxSeries]
	}
	for _, k := range keys {
		name := k.group
		switch {
		case len(q.By) == 0:
			name = cols[k.col].label
		case len(cols) > 1:
			name = k.group + " " + cols[k.col].label
		}
		ts := make([]float64, 0, len(pts[k]))
		for t := range pts[k] {
			ts = append(ts, t)
		}
		sort.Float64s(ts)
		sr := Series{Name: name, Points: make([][2]float64, 0, len(ts))}
		for _, t := range ts {
			sr.Points = append(sr.Points, [2]float64{t, pts[k][t]})
		}
		// Counts are zero in buckets with no rows, not missing.
		if cols[k.col].count {
			sr.Points = zeroFill(sr.Points, end, rng, step)
		}
		out.Series = append(out.Series, sr)
	}
	return out
}

// shapeRows answers a raw rows query: a table whose first column is the time
// (RFC 3339) and then one column per field, newest first.
func shapeRows(q *oql.Query, rows []map[string]any, compiled string) *oqlResult {
	fields := q.RowColumns()
	out := &oqlResult{Kind: "table", Compiled: compiled, Series: []Series{}, Rows: make([]map[string]any, 0, len(rows)),
		Columns: []oqlColumn{{Key: "time", Label: "time", Kind: "time"}}}
	numeric := make([]bool, len(fields))
	for i, f := range fields {
		lf := strings.ToLower(f)
		numeric[i] = q.Source == oql.Spans && (lf == "duration" || lf == "duration_ms")
		label := f
		if numeric[i] {
			label = "duration (ms)"
		}
		out.Columns = append(out.Columns, oqlColumn{Key: "f" + strconv.Itoa(i), Label: label, Numeric: numeric[i]})
	}
	for _, row := range rows {
		clean := map[string]any{"time": nil}
		if t := num(row["t"]); !math.IsNaN(t) {
			clean["time"] = time.UnixMilli(int64(t * 1000)).UTC().Format(time.RFC3339Nano)
		}
		for i, f := range fields {
			k := "f" + strconv.Itoa(i)
			v := row[k]
			if q.Source != oql.Events {
				v = row[q.RowField(f)]
			}
			switch {
			case numeric[i]:
				if n := num(v); !math.IsNaN(n) {
					clean[k] = math.Round(n*1000) / 1000
				} else {
					clean[k] = nil
				}
				continue
			case q.Source == oql.Spans && strings.EqualFold(f, "error"):
				v = map[bool]string{true: "error", false: "ok"}[fmt.Sprint(v) == "2"]
			case q.Source == oql.Spans && strings.EqualFold(f, "kind"):
				v = map[string]string{"0": "unspecified", "1": "internal", "2": "server", "3": "client", "4": "producer", "5": "consumer"}[fmt.Sprint(v)]
			}
			if v == nil {
				clean[k] = ""
			} else {
				clean[k] = fmt.Sprint(v)
			}
		}
		out.Rows = append(out.Rows, clean)
	}
	return out
}

// ---- CRUD -----------------------------------------------------------------------

func scanDashboard(row pgx.Row) (Dashboard, error) {
	var d Dashboard
	var raw, vars, layout []byte
	err := row.Scan(&d.ID, &d.Title, &d.Description, &d.Tags, &raw, &vars, &layout, &d.CreatedBy, &d.CreatedAt, &d.UpdatedAt, &d.Version)
	if err != nil {
		return d, err
	}
	return d, d.decode(raw, vars, layout)
}

// decode fills panels, variables, rows and settings from their stored JSON;
// boards saved before the grid get their packed layouts.
func (d *Dashboard) decode(raw, vars, layout []byte) error {
	err := json.Unmarshal(raw, &d.Panels)
	if err == nil && len(vars) > 0 {
		err = json.Unmarshal(vars, &d.Variables)
	}
	if err == nil && len(layout) > 0 {
		var l dashboardLayout
		if err = json.Unmarshal(layout, &l); err == nil {
			d.Rows, d.Settings = l.Rows, l.Settings
		}
	}
	if d.Panels == nil {
		d.Panels = []Panel{}
	}
	if d.Variables == nil {
		d.Variables = []Variable{}
	}
	if d.Tags == nil {
		d.Tags = []string{}
	}
	packLegacy(d.Panels)
	return err
}

// layoutJSON is what the layout column stores for d.
func (d *Dashboard) layoutJSON() []byte {
	b, _ := json.Marshal(dashboardLayout{Rows: d.Rows, Settings: d.Settings})
	return b
}

const dashboardCols = `id, title, description, tags, panels, variables, layout, created_by, created_at, updated_at, version`

// starredIDs are the dashboards the user starred in the account.
func (s *Server) starredIDs(ctx context.Context, sess Session) (map[string]bool, error) {
	rows, err := s.store.DB.Query(ctx, `SELECT dashboard_id FROM dashboard_stars WHERE tenant_id = $1 AND username = $2`, sess.TenantID, sess.Username)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out[id] = true
	}
	return out, rows.Err()
}

// dashboardsList answers GET /api/dashboards?q=: the account's dashboards
// with their panel count, whether the user starred them and a mini map of
// their layout (q filters by title, description or tag).
func (s *Server) dashboardsList(w http.ResponseWriter, r *http.Request, sess Session) {
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	stars, err := s.starredIDs(r.Context(), sess)
	if err != nil {
		s.internalError(w, err)
		return
	}
	rows, err := s.store.DB.Query(r.Context(), `SELECT `+dashboardCols+` FROM dashboards WHERE tenant_id = $1 ORDER BY lower(title)`, sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		d, err := scanDashboard(rows)
		if err != nil {
			s.internalError(w, err)
			return
		}
		if q != "" && !strings.Contains(strings.ToLower(d.Title+" "+d.Description+" "+strings.Join(d.Tags, " ")), q) {
			continue
		}
		sources := map[string]bool{}
		for _, p := range d.Panels {
			sources[p.Source] = true
		}
		src := []string{}
		for _, k := range []string{"metrics", "logs", "events"} {
			if sources[k] {
				src = append(src, k)
			}
		}
		out = append(out, map[string]any{"id": d.ID, "title": d.Title, "description": d.Description, "tags": d.Tags,
			"panels": len(d.Panels), "sources": src, "created_by": d.CreatedBy, "updated_at": d.UpdatedAt,
			"created_at": d.CreatedAt, "starred": stars[d.ID], "rows": len(d.Rows), "thumb": thumbs(d.Panels), "version": d.Version})
	}
	if err := rows.Err(); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) dashboardGet(w http.ResponseWriter, r *http.Request, sess Session) {
	d, err := scanDashboard(s.store.DB.QueryRow(r.Context(), `SELECT `+dashboardCols+` FROM dashboards WHERE tenant_id = $1 AND id = $2`, sess.TenantID, r.PathValue("id")))
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "dashboard not found")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	// Without the templates module the variables stay stored but unseen.
	if !s.moduleOn(r.Context(), sess, features.Templates) {
		d.Variables = []Variable{}
	}
	if err := s.store.DB.QueryRow(r.Context(), `SELECT EXISTS (SELECT 1 FROM dashboard_stars WHERE tenant_id = $1 AND username = $2 AND dashboard_id = $3)`,
		sess.TenantID, sess.Username, d.ID).Scan(&d.Starred); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, d)
}

func uniqueTitle(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && pg.Code == "23505"
}

func (s *Server) dashboardCreate(w http.ResponseWriter, r *http.Request, sess Session) {
	var d Dashboard
	if err := readJSON(r, &d); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	s.insertDashboard(w, r, sess, d)
}

// insertDashboard validates and stores a new dashboard (create and import).
func (s *Server) insertDashboard(w http.ResponseWriter, r *http.Request, sess Session, d Dashboard) {
	if err := d.validate(s.modules(r.Context(), sess)); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	panels, _ := json.Marshal(d.Panels)
	vars, _ := json.Marshal(d.Variables)
	d.ID = randomHex(8)
	tag, err := s.store.DB.Exec(r.Context(), `INSERT INTO dashboards (id, tenant_id, title, description, tags, panels, variables, layout, created_by, updated_by)
		SELECT $1, $2, $3, $4, $5, $6, $9, $10, $7, $7 WHERE (SELECT count(*) FROM dashboards WHERE tenant_id = $2) < $8`,
		d.ID, sess.TenantID, d.Title, d.Description, d.Tags, panels, sess.Username, maxDashboards, vars, d.layoutJSON())
	if uniqueTitle(err) {
		writeError(w, http.StatusConflict, "a dashboard with this title already exists")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusConflict, fmt.Sprintf("at most %d dashboards per account", maxDashboards))
		return
	}
	r.SetPathValue("id", d.ID)
	w.WriteHeader(http.StatusCreated)
	s.dashboardGet(w, r, sess)
}

func (s *Server) dashboardUpdate(w http.ResponseWriter, r *http.Request, sess Session) {
	var d Dashboard
	if err := readJSON(r, &d); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	s.saveDashboard(w, r, sess, d)
}

func (s *Server) dashboardDelete(w http.ResponseWriter, r *http.Request, sess Session) {
	var title string
	err := s.store.DB.QueryRow(r.Context(), `DELETE FROM dashboards WHERE tenant_id = $1 AND id = $2 RETURNING title`, sess.TenantID, r.PathValue("id")).Scan(&title)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "dashboard not found")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	s.audit(r, sess, "dashboard.delete", auditTarget{Type: "dashboard", ID: r.PathValue("id"), Label: title}, nil)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) dashboardRoutes(rt routes) {
	rt.authed("GET /api/dashboards", s.dashboardsList)
	rt.authed("POST /api/dashboards", s.dashboardCreate)
	rt.authed("GET /api/dashboards/{id}", s.dashboardGet)
	rt.authed("PUT /api/dashboards/{id}", s.dashboardUpdate)
	rt.authed("DELETE /api/dashboards/{id}", s.dashboardDelete)
	rt.authed("PUT /api/dashboards/{id}/star", s.dashboardStar)
	rt.authed("DELETE /api/dashboards/{id}/star", s.dashboardStar)
	rt.authed("GET /api/dashboards/{id}/versions", s.dashboardVersions)
	rt.authed("GET /api/dashboards/{id}/versions/{version}", s.dashboardVersionGet)
	rt.authed("POST /api/dashboards/{id}/versions/{version}/restore", s.dashboardVersionRestore)
	rt.heavy("POST /api/query/oql", s.oqlQuery)
}
