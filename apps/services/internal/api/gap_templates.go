package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/nochaosio/nochaos/apps/services/internal/envs"
	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/oql"
)

// Module templates (docs/gaps.md): dashboard variables, a gallery of
// ready-made dashboards, JSON import and export. The portal adds TV mode.
// Module analytics: funnel(), percentage(), filter() and COMPARE WITH in the
// query language, run by POST /api/query/oql and the funnel builder.

type featureSet = features.Set

const errAnalyticsOff = "funnel(), percentage(), filter() and COMPARE WITH need the analytics module, which is off for this account"

const maxVariables = 8

var varNameRe = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,30}$`)

// Variable is a dashboard variable: panel queries say $name and the portal
// puts the chosen value there before running them.
type Variable struct {
	Name       string   `json:"name"`
	Label      string   `json:"label,omitempty"`
	Kind       string   `json:"kind"`             // custom | query
	Source     string   `json:"source,omitempty"` // query: metrics | logs | spans | events
	Query      string   `json:"query,omitempty"`  // query: PromQL, or a logs/events query grouped BY one field
	Field      string   `json:"field,omitempty"`  // metrics: the label whose values are offered
	Values     []string `json:"values,omitempty"` // custom
	Default    string   `json:"default,omitempty"`
	IncludeAll bool     `json:"include_all,omitempty"` // adds "All": .* for PromQL regex matchers, * for the query language
}

// validateVariables checks the variables; without the templates module they
// are dropped (an update keeps the stored ones, see dashboardUpdate).
func (d *Dashboard) validateVariables(set featureSet) error {
	if !set.On(features.Templates) || d.Variables == nil {
		d.Variables = []Variable{}
		return nil
	}
	if len(d.Variables) > maxVariables {
		return fmt.Errorf("at most %d variables per dashboard", maxVariables)
	}
	seen := map[string]bool{}
	for i := range d.Variables {
		v := &d.Variables[i]
		v.Name = strings.TrimPrefix(strings.TrimSpace(v.Name), "$")
		v.Label = strings.TrimSpace(v.Label)
		if !varNameRe.MatchString(v.Name) {
			return fmt.Errorf("variable %d: the name takes letters, digits and _ (at most 31), e.g. service", i+1)
		}
		if seen[strings.ToLower(v.Name)] {
			return fmt.Errorf("variable $%s is defined twice", v.Name)
		}
		seen[strings.ToLower(v.Name)] = true
		if len(v.Label) > 60 || len(v.Default) > 200 {
			return fmt.Errorf("variable $%s: label (60) or default (200) too long", v.Name)
		}
		switch v.Kind {
		case "custom":
			v.Source, v.Query, v.Field = "", "", ""
			clean := []string{}
			for _, x := range v.Values {
				if x = strings.TrimSpace(x); x != "" && len(x) <= 200 && len(clean) < 100 {
					clean = append(clean, x)
				}
			}
			if len(clean) == 0 {
				return fmt.Errorf("variable $%s: a custom variable needs at least one value", v.Name)
			}
			v.Values = clean
		case "query":
			v.Values = nil
			v.Query = strings.TrimSpace(v.Query)
			if v.Query == "" || len(v.Query) > 2000 {
				return fmt.Errorf("variable $%s: a query is required (at most 2000 characters)", v.Name)
			}
			switch v.Source {
			case "metrics":
				if !promLabelRe.MatchString(v.Field) {
					return fmt.Errorf("variable $%s: name the label whose values are offered, e.g. service_name", v.Name)
				}
			case "logs", "spans", "events":
				q, err := oql.Parse(v.Query)
				if err != nil {
					return fmt.Errorf("variable $%s: %w", v.Name, err)
				}
				if string(q.Source) != v.Source || len(q.By) != 1 || q.TimeSeries || q.Funnel != nil || q.Rows() {
					return fmt.Errorf("variable $%s: the query reads FROM %s and groups BY one field, e.g. count() FROM %s BY service", v.Name, v.Source, v.Source)
				}
			default:
				return fmt.Errorf("variable $%s: source must be metrics, logs, spans or events", v.Name)
			}
		default:
			return fmt.Errorf("variable $%s: kind must be custom or query", v.Name)
		}
	}
	return nil
}

var promLabelRe = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,99}$`)

// withDefaults puts each variable's default (or a stand-in) in a query, so a
// panel that says '$service' can be parsed when the dashboard is saved.
func (d *Dashboard) withDefaults(q string) string {
	if len(d.Variables) == 0 || !strings.Contains(q, "$") {
		return q
	}
	vars := append([]Variable(nil), d.Variables...)
	// Longer names first: $service_name before $service.
	sort.Slice(vars, func(i, j int) bool { return len(vars[i].Name) > len(vars[j].Name) })
	for _, v := range vars {
		val := v.Default
		if val == "" && len(v.Values) > 0 {
			val = v.Values[0]
		}
		if val == "" {
			val = "x"
		}
		val = strings.NewReplacer(`\`, `\\`, `'`, `\'`, `"`, `\"`).Replace(val)
		q = strings.ReplaceAll(q, "${"+v.Name+"}", val)
		q = strings.ReplaceAll(q, "$"+v.Name, val)
	}
	return q
}

// ---- analytics: funnels and COMPARE WITH -----------------------------------

// runFunnelOQL answers a funnel() query: one row per step with how many
// distinct values reached it, the share of the first step and of the step
// before.
func (s *Server) runFunnelOQL(ctx context.Context, tenant string, q *oql.Query, rng time.Duration, env []string, offset time.Duration) (*oqlResult, error) {
	sql, params, err := q.EventsAt(rng, env, offset)
	if err != nil {
		return nil, err
	}
	res, err := s.clickhouse(ctx, tenant, sql, params, 100)
	if err != nil {
		return nil, err
	}
	levels := map[int]float64{}
	for _, d := range res.Data {
		var lvl, n any
		_ = json.Unmarshal(d["level"], &lvl)
		_ = json.Unmarshal(d["n"], &n)
		levels[int(num(lvl))] += num(n)
	}
	return shapeFunnel(q, levels, sql), nil
}

// shapeFunnel turns "how many stopped at each level" into "how many reached
// each step".
func shapeFunnel(q *oql.Query, levels map[int]float64, compiled string) *oqlResult {
	out := &oqlResult{Kind: "funnel", Compiled: compiled, Series: []Series{}, Rows: []map[string]any{},
		Columns: []oqlColumn{{Key: "step", Label: "step"}, {Key: "count", Label: q.Funnel.Field, Numeric: true},
			{Key: "of_first", Label: "% of first", Numeric: true}, {Key: "of_prev", Label: "% of previous", Numeric: true}}}
	n := len(q.Funnel.Steps)
	reached := make([]float64, n)
	for lvl, c := range levels {
		for i := 0; i < lvl && i < n; i++ {
			reached[i] += c
		}
	}
	for i, st := range q.Funnel.Steps {
		row := map[string]any{"step": st.Name, "count": reached[i], "of_first": nil, "of_prev": nil}
		if reached[0] > 0 {
			row["of_first"] = math.Round(reached[i]/reached[0]*10000) / 100
		}
		if i == 0 {
			row["of_prev"] = row["of_first"]
		} else if reached[i-1] > 0 {
			row["of_prev"] = math.Round(reached[i]/reached[i-1]*10000) / 100
		}
		out.Rows = append(out.Rows, row)
	}
	return out
}

// compareLabel is how the shifted copy of a query is named ("1 day ago").
func compareLabel(d time.Duration) string {
	switch {
	case d%(7*24*time.Hour) == 0:
		return plural(int(d/(7*24*time.Hour)), "week") + " ago"
	case d%(24*time.Hour) == 0:
		return plural(int(d/(24*time.Hour)), "day") + " ago"
	case d%time.Hour == 0:
		return plural(int(d/time.Hour), "hour") + " ago"
	}
	return plural(int(d/time.Minute), "minute") + " ago"
}

func plural(n int, w string) string {
	if n == 1 {
		return "1 " + w
	}
	return fmt.Sprintf("%d %ss", n, w)
}

// mergeCompare joins a query and its copy over the shifted range: time
// series get the old series moved forward onto the current range, tables an
// extra column per aggregation.
func mergeCompare(cur, prev *oqlResult, offset time.Duration) *oqlResult {
	label := compareLabel(offset)
	out := *cur
	out.Compiled = cur.Compiled + "\n-- compared with the same query " + label + "\n" + prev.Compiled
	if cur.Kind == "timeseries" {
		out.Series = append([]Series{}, cur.Series...)
		for _, sr := range prev.Series {
			moved := Series{Name: sr.Name + " (" + label + ")", Points: make([][2]float64, len(sr.Points))}
			for i, p := range sr.Points {
				moved.Points[i] = [2]float64{p[0] + offset.Seconds(), p[1]}
			}
			out.Series = append(out.Series, moved)
		}
		return &out
	}
	// Tables: match rows by their group keys.
	keyCols := []string{}
	aggCols := []oqlColumn{}
	for _, c := range cur.Columns {
		if c.Numeric {
			aggCols = append(aggCols, c)
		} else {
			keyCols = append(keyCols, c.Key)
		}
	}
	rowKey := func(r map[string]any) string {
		parts := make([]string, len(keyCols))
		for i, k := range keyCols {
			parts[i] = fmt.Sprint(r[k])
		}
		return strings.Join(parts, "\x00")
	}
	old := map[string]map[string]any{}
	for _, r := range prev.Rows {
		old[rowKey(r)] = r
	}
	out.Columns = append([]oqlColumn{}, cur.Columns...)
	for _, c := range aggCols {
		out.Columns = append(out.Columns, oqlColumn{Key: c.Key + "_prev", Label: c.Label + " (" + label + ")", Numeric: true},
			oqlColumn{Key: c.Key + "_change", Label: "change %", Numeric: true})
	}
	out.Rows = make([]map[string]any, 0, len(cur.Rows))
	for _, r := range cur.Rows {
		row := map[string]any{}
		for k, v := range r {
			row[k] = v
		}
		o := old[rowKey(r)]
		for _, c := range aggCols {
			row[c.Key+"_prev"], row[c.Key+"_change"] = nil, nil
			if o == nil {
				continue
			}
			pv, ok := o[c.Key].(float64)
			if !ok {
				continue
			}
			row[c.Key+"_prev"] = pv
			if cv, ok := r[c.Key].(float64); ok && pv != 0 {
				row[c.Key+"_change"] = math.Round((cv-pv)/math.Abs(pv)*10000) / 100
			}
		}
		out.Rows = append(out.Rows, row)
	}
	return &out
}

// funnelRun answers POST /api/funnels {field, steps: [{name, where}], where,
// range, env}: the funnel builder of the portal, written as a funnel() query.
func (s *Server) funnelRun(w http.ResponseWriter, r *http.Request, sess Session) {
	var req struct {
		Field string `json:"field"`
		Steps []struct {
			Name  string `json:"name"`
			Where string `json:"where"`
		} `json:"steps"`
		Where string `json:"where"`
		Range string `json:"range"`
		Env   string `json:"env"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	query, err := funnelQuery(req.Field, req.Where, func() [][2]string {
		out := make([][2]string, len(req.Steps))
		for i, st := range req.Steps {
			out[i] = [2]string{st.Name, st.Where}
		}
		return out
	}())
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	s.runQueryText(w, r, sess, query, req.Range, req.Env)
}

// funnelQuery writes the funnel() query of the builder; each step condition
// is parsed on its own first so an error names the step.
func funnelQuery(field, where string, steps [][2]string) (string, error) {
	if !varNameRe.MatchString(strings.ReplaceAll(field, ".", "_")) {
		return "", errors.New("pick the field that identifies a user or a session, e.g. user_id")
	}
	if len(steps) < 2 || len(steps) > oql.MaxFunnel {
		return "", fmt.Errorf("a funnel has from 2 to %d steps", oql.MaxFunnel)
	}
	parts := []string{field}
	for i, st := range steps {
		cond := strings.TrimSpace(st[1])
		if _, err := oql.Parse("count() FROM events WHERE " + cond); err != nil || cond == "" {
			return "", fmt.Errorf("step %d: write a condition such as type = 'cart.add'", i+1)
		}
		name := strings.TrimSpace(st[0])
		if name == "" {
			name = fmt.Sprintf("Step %d", i+1)
		}
		if len(name) > 60 {
			return "", fmt.Errorf("step %d: the name is longer than 60 characters", i+1)
		}
		parts = append(parts, "WHERE "+cond+" AS '"+strings.NewReplacer(`\`, `\\`, `'`, `\'`).Replace(name)+"'")
	}
	q := "funnel(" + strings.Join(parts, ", ") + ") FROM events"
	if where = strings.TrimSpace(where); where != "" {
		if _, err := oql.Parse("count() FROM events WHERE " + where); err != nil {
			return "", fmt.Errorf("filter: %w", err)
		}
		q += " WHERE " + where
	}
	return q, nil
}

// runQueryText runs a query written by the API itself through oqlQuery.
func (s *Server) runQueryText(w http.ResponseWriter, r *http.Request, sess Session, query, rng, env string) {
	body, _ := json.Marshal(map[string]string{"query": query, "range": rng, "env": env})
	r2 := r.Clone(r.Context())
	r2.Body = io.NopCloser(bytes.NewReader(body))
	r2.URL = &url.URL{Path: r.URL.Path}
	s.oqlQuery(w, r2, sess)
}

// ---- templates: gallery, import, export, variable values -------------------

// dashboardTemplate is one ready-made dashboard of the gallery.
type dashboardTemplate struct {
	ID       string
	Category string
	Needs    []features.Module // modules whose data or functions it reads
	Board    Dashboard
}

func (s *Server) templatesList(w http.ResponseWriter, r *http.Request, sess Session) {
	set := s.modules(r.Context(), sess)
	out := []map[string]any{}
	for _, t := range dashboardTemplates() {
		missing := []string{}
		for _, m := range t.Needs {
			if !set.On(m) {
				missing = append(missing, string(m))
			}
		}
		sources := map[string]bool{}
		for _, p := range t.Board.Panels {
			sources[p.Source] = true
		}
		src := []string{}
		for _, k := range []string{"metrics", "logs", "spans", "events"} {
			if sources[k] {
				src = append(src, k)
			}
		}
		vars := []string{}
		for _, v := range t.Board.Variables {
			vars = append(vars, "$"+v.Name)
		}
		out = append(out, map[string]any{"id": t.ID, "category": t.Category, "title": t.Board.Title, "description": t.Board.Description,
			"tags": t.Board.Tags, "panels": len(t.Board.Panels), "sources": src, "variables": vars, "missing_modules": missing,
			"preview": t.Board.Panels, "rows": t.Board.Rows})
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) templateInstall(w http.ResponseWriter, r *http.Request, sess Session) {
	var req struct {
		Title string `json:"title"`
	}
	_ = readJSON(r, &req)
	for _, t := range dashboardTemplates() {
		if t.ID != r.PathValue("id") {
			continue
		}
		d := t.Board
		d.Panels = append([]Panel(nil), t.Board.Panels...)
		d.Variables = append([]Variable(nil), t.Board.Variables...)
		d.Rows = append([]DashboardRow(nil), t.Board.Rows...)
		if strings.TrimSpace(req.Title) != "" {
			d.Title = req.Title
		}
		s.insertDashboard(w, r, sess, d)
		return
	}
	writeError(w, http.StatusNotFound, "template not found")
}

// exportVersion marks the JSON a dashboard is exported as.
const exportVersion = 1

func (s *Server) dashboardExport(w http.ResponseWriter, r *http.Request, sess Session) {
	d, err := scanDashboard(s.store.DB.QueryRow(r.Context(), `SELECT `+dashboardCols+` FROM dashboards WHERE tenant_id = $1 AND id = $2`, sess.TenantID, r.PathValue("id")))
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "dashboard not found")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	name := regexp.MustCompile(`[^a-z0-9]+`).ReplaceAllString(strings.ToLower(d.Title), "-")
	w.Header().Set("Content-Disposition", `attachment; filename="`+strings.Trim(name, "-")+`.dashboard.json"`)
	writeJSON(w, http.StatusOK, map[string]any{"nochaos_dashboard": exportVersion, "exported_at": time.Now().UTC(),
		"dashboard": exportedDashboard(d)})
}

// exportedDashboard is the content of a dashboard an export carries: rows
// and settings only when set, so an export of an old board reads as before.
func exportedDashboard(d Dashboard) map[string]any {
	out := map[string]any{"title": d.Title, "description": d.Description, "tags": d.Tags, "panels": d.Panels, "variables": d.Variables}
	if len(d.Rows) > 0 {
		out["rows"] = d.Rows
	}
	if d.Settings != nil {
		out["settings"] = d.Settings
	}
	return out
}

func (s *Server) dashboardImport(w http.ResponseWriter, r *http.Request, sess Session) {
	var req struct {
		Version   int       `json:"nochaos_dashboard"`
		Dashboard Dashboard `json:"dashboard"`
		Title     string    `json:"title"`       // optional new name
		Exported  time.Time `json:"exported_at"` // ignored
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.Version != exportVersion {
		writeError(w, http.StatusBadRequest, "this is not a dashboard exported by nochaos (nochaos_dashboard: 1)")
		return
	}
	if strings.TrimSpace(req.Title) != "" {
		req.Dashboard.Title = req.Title
	}
	s.insertDashboard(w, r, sess, req.Dashboard)
}

// variableValues answers POST /api/dashboard-tools/variable-values with the
// values a query variable offers (at most 200, sorted by how much data each
// has for logs and events, by name for metrics).
func (s *Server) variableValues(w http.ResponseWriter, r *http.Request, sess Session) {
	var req struct {
		Variable Variable `json:"variable"`
		Range    string   `json:"range"`
		Env      string   `json:"env"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	v := req.Variable
	v.Kind = "query"
	d := Dashboard{Variables: []Variable{v}}
	if err := d.validateVariables(features.AllOn()); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	v = d.Variables[0]
	envList, err := envs.Parse(req.Env)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	r.URL.RawQuery = url.Values{"range": {req.Range}}.Encode()
	if req.Range == "" {
		r.URL.RawQuery = ""
	}
	_, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	values := []string{}
	switch v.Source {
	case "metrics":
		if !s.moduleOn(r.Context(), sess, features.Metrics) {
			writeError(w, http.StatusBadRequest, "the metrics module is off for this account")
			return
		}
		res, err := s.query(ctx, sess.TenantID, v.Query, time.Now(), rng, 0)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		seen := map[string]bool{}
		for _, smp := range res {
			if x := smp.Metric[v.Field]; x != "" && !seen[x] {
				seen[x] = true
				values = append(values, x)
			}
		}
		sort.Strings(values)
	default:
		mod := oqlModule(oql.Source(v.Source))
		if !s.moduleOn(r.Context(), sess, mod) {
			writeError(w, http.StatusBadRequest, "the "+string(mod)+" module is off for this account")
			return
		}
		q, _ := oql.Parse(v.Query)
		q.Limit = 200
		res, err := s.runOQL(ctx, sess.TenantID, q, rng, envList)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		for _, row := range res.Rows {
			if x := fmt.Sprint(row["g0"]); x != "" && x != "(none)" {
				values = append(values, x)
			}
		}
	}
	if len(values) > 200 {
		values = values[:200]
	}
	writeJSON(w, http.StatusOK, map[string]any{"values": values})
}

func (s *Server) templatesRoutes(rt routes) {
	rt.authed("GET /api/dashboard-tools/templates", s.templatesList)
	rt.authed("POST /api/dashboard-tools/templates/{id}/install", s.templateInstall)
	rt.authed("GET /api/dashboard-tools/export/{id}", s.dashboardExport)
	rt.authed("POST /api/dashboard-tools/import", s.dashboardImport)
	rt.heavy("POST /api/dashboard-tools/variable-values", s.variableValues)
	rt.heavy("POST /api/funnels", s.funnelRun)
}
