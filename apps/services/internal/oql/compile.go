package oql

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/envs"
)

// ---- logs: LogsQL --------------------------------------------------------------

// logField maps the friendly names to the stored log fields (OTLP logs in
// VictoriaLogs); any other name is used as it is.
func logField(f string) string {
	switch strings.ToLower(f) {
	case "message", "msg", "body":
		return "_msg"
	case "service":
		return "service.name"
	case "env", "environment":
		return "deployment.environment.name"
	case "time", "timestamp":
		return "_time"
	case "level", "severity":
		// The consume pipeline derives "level" from severity_text, or from
		// severity_number when the SDK sends no text (transform/level,
		// issue #65); the record's own level attribute wins. Values keep
		// the case they came with, so comparisons ignore case.
		return "level"
	}
	return f
}

// levelRegex matches any of the level names, ignoring case, with WARN and
// WARNING as one level (both are common).
func levelRegex(vals []Value) string {
	seen := map[string]bool{}
	var alts []string
	for _, v := range vals {
		l := strings.ToLower(strings.TrimSpace(v.Text))
		names := []string{l}
		if l == "warn" || l == "warning" {
			names = []string{"warn", "warning"}
		}
		for _, n := range names {
			if !seen[n] {
				seen[n] = true
				alts = append(alts, regexp.QuoteMeta(n))
			}
		}
	}
	return "(?i)^(" + strings.Join(alts, "|") + ")$"
}

// spanField maps the friendly names to the fields VictoriaTraces stores
// (span attributes under span_attr:, resource attributes under
// resource_attr:). Any other name is a span attribute; resource.<key> is a
// resource attribute. duration is in milliseconds (duration_ms, computed by
// a math pipe from the stored nanoseconds).
func spanField(f string) string {
	switch l := strings.ToLower(f); l {
	case "service", "service.name":
		return "resource_attr:service.name"
	case "env", "environment":
		return "resource_attr:deployment.environment.name"
	case "name", "operation", "span.name":
		return "name"
	case "duration", "duration_ms":
		return "duration_ms"
	case "status", "status_code", "error":
		return "status_code"
	case "time", "timestamp":
		return "_time"
	case "trace_id", "span_id", "parent_span_id", "kind", "scope_name", "_msg", "_time":
		return l
	}
	if strings.HasPrefix(f, "resource.") {
		return "resource_attr:" + strings.TrimPrefix(f, "resource.")
	}
	return "span_attr:" + f
}

// fieldFor maps a field name for the store of a logs or spans query.
func fieldFor(src Source, f string) string {
	if src == Spans {
		return spanField(f)
	}
	return logField(f)
}

// spanKinds and spanStatus turn the names people write into the numbers
// VictoriaTraces stores (OTLP SpanKind and StatusCode).
var (
	spanKinds  = map[string]string{"unspecified": "0", "internal": "1", "server": "2", "client": "3", "producer": "4", "consumer": "5"}
	spanStatus = map[string]string{"unset": "0", "ok": "1", "error": "2"}
)

// spanCond rewrites the comparisons of spans whose stored form differs from
// what people write: error = true, status = 'error', kind = 'server' and
// duration in milliseconds (stored in nanoseconds, filtered before the math
// pipe). It answers ok = false for every other condition.
func spanCond(c *Cond) (string, bool, error) {
	switch strings.ToLower(c.Field) {
	case "error":
		if c.Op != "=" && c.Op != "!=" {
			return "", true, fmt.Errorf("error takes = true or = false")
		}
		v := strings.ToLower(c.Values[0].Text)
		yes := v == "true" || v == "1"
		if !yes && v != "false" && v != "0" {
			return "", true, fmt.Errorf("error takes = true or = false")
		}
		if (c.Op == "!=") == yes {
			return `-status_code:="2"`, true, nil
		}
		return `status_code:="2"`, true, nil
	case "status", "kind":
		names := spanStatus
		if strings.ToLower(c.Field) == "kind" {
			names = spanKinds
		}
		cp := *c
		cp.Field = map[string]string{"status": "status_code", "kind": "kind"}[strings.ToLower(c.Field)]
		cp.Values = make([]Value, len(c.Values))
		for i, v := range c.Values {
			cp.Values[i] = v
			if n, ok := names[strings.ToLower(v.Text)]; ok && !v.IsNum {
				cp.Values[i] = Value{Text: n}
			}
		}
		s, err := logsCond(&cp, Logs)
		return s, true, err
	case "duration", "duration_ms":
		cp := *c
		cp.Field = "duration"
		cp.Values = make([]Value, len(c.Values))
		for i, v := range c.Values {
			if !v.IsNum {
				return "", true, fmt.Errorf("duration is compared with a number of milliseconds, e.g. duration > 500")
			}
			ns := v.Num * 1e6
			cp.Values[i] = Value{Num: ns, IsNum: true, Text: strconv.FormatFloat(ns, 'f', 0, 64)}
		}
		s, err := logsCond(&cp, Logs)
		return s, true, err
	}
	return "", false, nil
}

// lq quotes a value as a LogsQL string literal.
func lq(s string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(s) + `"`
}

// lfield quotes a field name for LogsQL when it has characters outside the
// plain set (dots are fine in LogsQL field names).
func lfield(f string) string {
	if regexp.MustCompile(`^[A-Za-z0-9_.]+$`).MatchString(f) {
		return f
	}
	return lq(f)
}

// matchAll is field = '*': the "All" value of a dashboard variable
// (module templates) keeps every row instead of the literal text "*".
func matchAll(c *Cond) bool {
	return c.Op == "=" && len(c.Values) == 1 && !c.Values[0].IsNum && c.Values[0].Text == "*"
}

func logsCond(c *Cond, src Source) (string, error) {
	if matchAll(c) {
		return "*", nil
	}
	if src == Spans {
		if s, ok, err := spanCond(c); ok {
			return s, err
		}
	}
	f := lfield(fieldFor(src, c.Field))
	v := c.Values[0]
	if src == Logs && f == "level" {
		switch c.Op {
		case "=", "in":
			return f + ":~" + lq(levelRegex(c.Values)), nil
		case "!=", "notin":
			return "-" + f + ":~" + lq(levelRegex(c.Values)), nil
		}
	}
	switch c.Op {
	case "=":
		return f + ":=" + lq(v.Text), nil
	case "!=":
		return "-" + f + ":=" + lq(v.Text), nil
	case ">", ">=", "<", "<=":
		return f + ":" + c.Op + strconv.FormatFloat(v.Num, 'f', -1, 64), nil
	case "~":
		return f + ":~" + lq("(?i)"+regexp.QuoteMeta(v.Text)), nil
	case "!~":
		return "-" + f + ":~" + lq("(?i)"+regexp.QuoteMeta(v.Text)), nil
	case "in", "notin":
		vals := make([]string, len(c.Values))
		for i, x := range c.Values {
			vals[i] = lq(x.Text)
		}
		s := f + ":in(" + strings.Join(vals, ",") + ")"
		if c.Op == "notin" {
			s = "-" + s
		}
		return s, nil
	}
	return "", fmt.Errorf("unknown operator %s", c.Op)
}

func logsExpr(e *Expr, src Source) (string, error) {
	switch {
	case e.Cond != nil:
		return logsCond(e.Cond, src)
	case e.Not != nil:
		in, err := logsExpr(e.Not, src)
		return "NOT (" + in + ")", err
	}
	parts, op := e.And, " AND "
	if e.Or != nil {
		parts, op = e.Or, " OR "
	}
	out := make([]string, len(parts))
	for i, p := range parts {
		s, err := logsExpr(p, src)
		if err != nil {
			return "", err
		}
		out[i] = "(" + s + ")"
	}
	return strings.Join(out, op), nil
}

func logsAgg(a Agg, i int, src Source) (string, error) {
	name := "a" + strconv.Itoa(i)
	if a.Cond == nil {
		return logsPlainAgg(a, src) + " as " + name, nil
	}
	cond, err := logsExpr(a.Cond, src)
	if err != nil {
		return "", err
	}
	if a.Pct {
		// The share is computed by the math pipe after stats (logsPct).
		return "count() if (" + cond + ") as " + name + "_n, count() as " + name + "_d", nil
	}
	return logsPlainAgg(a, src) + " if (" + cond + ") as " + name, nil
}

// logsPct is the math pipe that turns the counts of percentage() into a share.
func logsPct(q *Query) string {
	s := ""
	for i, a := range q.Aggs {
		if a.Pct {
			n := "a" + strconv.Itoa(i)
			s += " | math (" + n + "_n * 100 / " + n + "_d) as " + n
		}
	}
	return s
}

func logsPlainAgg(a Agg, src Source) string {
	f := lfield(fieldFor(src, a.Field))
	var fn string
	switch a.Fn {
	case "count":
		fn = "count()"
	case "uniq":
		fn = "count_uniq(" + f + ")"
	case "sum", "avg", "min", "max":
		fn = a.Fn + "(" + f + ")"
	default: // pNN
		fn = "quantile(0." + strings.TrimPrefix(a.Fn, "p") + ", " + f + ")"
	}
	return fn
}

// Logs is the LogsQL of a logs or spans query (spans run on VictoriaTraces,
// which answers LogsQL too); env, when set, adds the environments (one name
// or several, validated by the caller with package envs). The time range
// goes in the request (start/end), not in the query.
func (q *Query) Logs(rng time.Duration, env []string) (string, error) {
	if q.Source != Logs && q.Source != Spans {
		return "", fmt.Errorf("not a logs or spans query")
	}
	if q.Funnel != nil {
		return "", fmt.Errorf("funnel() reads events")
	}
	filter := "*"
	if q.Where != nil {
		w, err := logsExpr(q.Where, q.Source)
		if err != nil {
			return "", err
		}
		filter = w
	}
	if f := envs.LogsQLFilter(lfield(fieldFor(q.Source, "env")), env); f != "" {
		filter = "(" + filter + ") AND " + f
	}
	if q.Source == Spans {
		// Only spans (VictoriaTraces also stores trace index rows), and the
		// duration in milliseconds for aggregations and lists.
		filter = "span_id:* AND (" + filter + ") | math (duration / 1000000) as duration_ms"
	}
	if q.Rows() {
		cols := []string{"_time"}
		for _, f := range q.RowColumns() {
			cols = append(cols, lfield(fieldFor(q.Source, f)))
		}
		return filter + " | sort by (_time desc) | limit " + strconv.Itoa(q.limit()) + " | fields " + strings.Join(cols, ", "), nil
	}
	var by []string
	if q.TimeSeries {
		by = append(by, "_time:"+durLQ(q.StepFor(rng)))
	}
	for i, f := range q.By {
		by = append(by, lfield(fieldFor(q.Source, f))+" as g"+strconv.Itoa(i))
	}
	aggs := make([]string, len(q.Aggs))
	for i, a := range q.Aggs {
		var err error
		if aggs[i], err = logsAgg(a, i, q.Source); err != nil {
			return "", err
		}
	}
	s := filter + " | stats "
	if len(by) > 0 {
		// LogsQL names the grouped fields itself; renaming happens below.
		names := make([]string, len(by))
		for i, b := range by {
			names[i] = strings.Split(b, " as ")[0]
		}
		s += "by (" + strings.Join(names, ", ") + ") "
	}
	s += strings.Join(aggs, ", ")
	s += logsPct(q)
	for i, f := range q.By {
		s += " | rename " + lfield(fieldFor(q.Source, f)) + " as g" + strconv.Itoa(i)
	}
	if !q.TimeSeries && len(q.By) > 0 {
		s += " | sort by (a0 desc) | limit " + strconv.Itoa(q.limit())
	}
	return s, nil
}

// RowField is the stored name of a column of a raw rows query over logs or
// spans (the key of that column in the store's answer).
func (q *Query) RowField(f string) string {
	return fieldFor(q.Source, f)
}

func durLQ(d time.Duration) string {
	if d%time.Hour == 0 {
		return strconv.Itoa(int(d/time.Hour)) + "h"
	}
	return strconv.Itoa(int(d/time.Minute)) + "m"
}

func (q *Query) limit() int {
	if q.Limit > 0 {
		return q.Limit
	}
	return 100
}

// ---- events: ClickHouse SQL ---------------------------------------------------

var pathSeg = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

// eventField is a ClickHouse expression for a field: the columns of
// oop.events, or a path inside the JSON body (body.amount or just amount).
// numeric turns body values into Float64 (NULL when not a number).
func eventField(f string, numeric bool) (string, error) {
	switch strings.ToLower(f) {
	case "type", "event_type":
		return "event_type", nil
	case "env", "environment":
		return "environment", nil
	case "timestamp", "time":
		return "timestamp", nil
	}
	path := strings.TrimPrefix(f, "body.")
	for _, seg := range strings.Split(path, ".") {
		if !pathSeg.MatchString(seg) {
			return "", fmt.Errorf("invalid event field %q", f)
		}
	}
	expr := "body." + path
	if numeric {
		return "toFloat64OrNull(toString(" + expr + "))", nil
	}
	return "toString(" + expr + ")", nil
}

type sqlb struct {
	params map[string]string
	n      int
}

// envWhere filters events to the environments of env (not empty), every
// name a bound parameter: environment = {p:String} for one, environment IN
// ({p0:String}, {p1:String}) for several.
func (b *sqlb) envWhere(env []string) string {
	if len(env) == 1 {
		return "environment = " + b.bind("String", env[0])
	}
	ph := make([]string, len(env))
	for i, e := range env {
		ph[i] = b.bind("String", e)
	}
	return "environment IN (" + strings.Join(ph, ", ") + ")"
}

func (b *sqlb) bind(typ, v string) string {
	name := "p" + strconv.Itoa(b.n)
	b.n++
	b.params[name] = v
	return "{" + name + ":" + typ + "}"
}

func (b *sqlb) cond(c *Cond) (string, error) {
	if matchAll(c) {
		return "1 = 1", nil
	}
	numeric := c.Op == ">" || c.Op == ">=" || c.Op == "<" || c.Op == "<=" || ((c.Op == "=" || c.Op == "!=") && c.Values[0].IsNum)
	f, err := eventField(c.Field, numeric)
	if err != nil {
		return "", err
	}
	v := c.Values[0]
	switch c.Op {
	case "=", "!=", ">", ">=", "<", "<=":
		if numeric {
			return f + " " + c.Op + " " + b.bind("Float64", v.Text), nil
		}
		return f + " " + c.Op + " " + b.bind("String", v.Text), nil
	case "~":
		return "positionCaseInsensitiveUTF8(" + f + ", " + b.bind("String", v.Text) + ") > 0", nil
	case "!~":
		return "positionCaseInsensitiveUTF8(" + f + ", " + b.bind("String", v.Text) + ") = 0", nil
	case "in", "notin":
		vals := make([]string, len(c.Values))
		for i, x := range c.Values {
			vals[i] = b.bind("String", x.Text)
		}
		op := " IN "
		if c.Op == "notin" {
			op = " NOT IN "
		}
		return f + op + "(" + strings.Join(vals, ", ") + ")", nil
	}
	return "", fmt.Errorf("unknown operator %s", c.Op)
}

func (b *sqlb) expr(e *Expr) (string, error) {
	switch {
	case e.Cond != nil:
		return b.cond(e.Cond)
	case e.Not != nil:
		in, err := b.expr(e.Not)
		return "NOT (" + in + ")", err
	}
	parts, op := e.And, " AND "
	if e.Or != nil {
		parts, op = e.Or, " OR "
	}
	out := make([]string, len(parts))
	for i, p := range parts {
		s, err := b.expr(p)
		if err != nil {
			return "", err
		}
		out[i] = "(" + s + ")"
	}
	return strings.Join(out, op), nil
}

func (b *sqlb) agg(a Agg) (string, error) {
	if a.Cond == nil {
		return eventsAgg(a)
	}
	cond, err := b.expr(a.Cond)
	if err != nil {
		return "", err
	}
	if a.Pct {
		return "100 * countIf(" + cond + ") / count()", nil
	}
	if a.Fn == "count" {
		if a.Field == "" {
			return "countIf(" + cond + ")", nil
		}
		f, err := eventField(a.Field, false)
		return "countIf(" + f + " != '' AND (" + cond + "))", err
	}
	if a.Fn == "uniq" {
		f, err := eventField(a.Field, false)
		return "uniqIf(" + f + ", " + cond + ")", err
	}
	f, err := eventField(a.Field, true)
	if err != nil {
		return "", err
	}
	switch a.Fn {
	case "sum", "avg", "min", "max":
		return a.Fn + "If(" + f + ", " + cond + ")", nil
	}
	return "quantileIf(0." + strings.TrimPrefix(a.Fn, "p") + ")(" + f + ", " + cond + ")", nil
}

func eventsAgg(a Agg) (string, error) {
	if a.Fn == "count" {
		if a.Field == "" {
			return "count()", nil
		}
		f, err := eventField(a.Field, false)
		return "countIf(" + f + " != '')", err
	}
	if a.Fn == "uniq" {
		f, err := eventField(a.Field, false)
		return "uniq(" + f + ")", err
	}
	f, err := eventField(a.Field, true)
	if err != nil {
		return "", err
	}
	switch a.Fn {
	case "sum", "avg", "min", "max":
		return a.Fn + "(" + f + ")", nil
	}
	return "quantile(0." + strings.TrimPrefix(a.Fn, "p") + ")(" + f + ")", nil
}

// Events is the ClickHouse SQL of an events query with its bound parameters.
// Columns: t (unix seconds, time series only), g0.. (BY fields), a0.. (aggregations).
func (q *Query) Events(rng time.Duration, env []string) (string, map[string]string, error) {
	return q.EventsAt(rng, env, 0)
}

// timeWhere limits oop.events to the range ending offset before now.
func (b *sqlb) timeWhere(rng, offset time.Duration) []string {
	b.params["secs"] = strconv.Itoa(int((rng + offset).Seconds()))
	where := []string{"timestamp >= now64(3) - INTERVAL {secs:UInt32} SECOND"}
	if offset > 0 {
		b.params["off"] = strconv.Itoa(int(offset.Seconds()))
		where = append(where, "timestamp < now64(3) - INTERVAL {off:UInt32} SECOND")
	}
	return where
}

// EventsAt is Events over the range ending offset before now (COMPARE WITH).
func (q *Query) EventsAt(rng time.Duration, env []string, offset time.Duration) (string, map[string]string, error) {
	if q.Source != Events {
		return "", nil, fmt.Errorf("not an events query")
	}
	b := &sqlb{params: map[string]string{}}
	if q.Funnel != nil {
		return b.funnel(q, rng, env, offset)
	}
	if q.Rows() {
		return b.rows(q, rng, env, offset)
	}
	var sel, group []string
	if q.TimeSeries {
		b.params["step"] = strconv.Itoa(int(q.StepFor(rng).Seconds()))
		sel = append(sel, "toUnixTimestamp(toStartOfInterval(timestamp, INTERVAL {step:UInt32} SECOND)) AS t")
		group = append(group, "t")
	}
	for i, f := range q.By {
		e, err := eventField(f, false)
		if err != nil {
			return "", nil, err
		}
		g := "g" + strconv.Itoa(i)
		sel = append(sel, e+" AS "+g)
		group = append(group, g)
	}
	for i, a := range q.Aggs {
		e, err := b.agg(a)
		if err != nil {
			return "", nil, err
		}
		sel = append(sel, e+" AS a"+strconv.Itoa(i))
	}
	where := b.timeWhere(rng, offset)
	if len(env) > 0 {
		where = append(where, b.envWhere(env))
	}
	if q.Where != nil {
		w, err := b.expr(q.Where)
		if err != nil {
			return "", nil, err
		}
		where = append(where, "("+w+")")
	}
	sql := "SELECT " + strings.Join(sel, ", ") + " FROM oop.events WHERE " + strings.Join(where, " AND ")
	if len(group) > 0 {
		sql += " GROUP BY " + strings.Join(group, ", ")
	}
	switch {
	case q.TimeSeries:
		sql += " ORDER BY t LIMIT 20000"
	case len(q.By) > 0:
		sql += " ORDER BY a0 DESC LIMIT " + strconv.Itoa(q.limit())
	}
	return sql, b.params, nil
}

// funnel compiles funnel(field, WHERE s1, WHERE s2, ...): for each distinct
// value of field, the deepest step reached in order within the range
// (windowFunnel), then how many values stopped at each level. Columns:
// level (0 = matched no step in order), n.
func (b *sqlb) funnel(q *Query, rng time.Duration, env []string, offset time.Duration) (string, map[string]string, error) {
	f, err := eventField(q.Funnel.Field, false)
	if err != nil {
		return "", nil, err
	}
	steps := make([]string, len(q.Funnel.Steps))
	for i, st := range q.Funnel.Steps {
		s, err := b.expr(st.Where)
		if err != nil {
			return "", nil, err
		}
		steps[i] = "(" + s + ")"
	}
	where := b.timeWhere(rng, offset)
	b.params["win"] = strconv.Itoa(int(rng.Seconds()))
	if len(env) > 0 {
		where = append(where, b.envWhere(env))
	}
	where = append(where, f+" != ''", "("+strings.Join(steps, " OR ")+")")
	if q.Where != nil {
		w, err := b.expr(q.Where)
		if err != nil {
			return "", nil, err
		}
		where = append(where, "("+w+")")
	}
	inner := "SELECT " + f + " AS u, windowFunnel({win:UInt32})(toDateTime(timestamp), " + strings.Join(steps, ", ") + ") AS level" +
		" FROM oop.events WHERE " + strings.Join(where, " AND ") + " GROUP BY u"
	return "SELECT level, count() AS n FROM (" + inner + ") GROUP BY level ORDER BY level", b.params, nil
}

// rows compiles a raw rows query over events: the newest matching events,
// t (unix seconds) and one column f0.. per field; body is the whole JSON.
func (b *sqlb) rows(q *Query, rng time.Duration, env []string, offset time.Duration) (string, map[string]string, error) {
	sel := []string{"toUnixTimestamp64Milli(timestamp) / 1000 AS t"}
	for i, f := range q.RowColumns() {
		e := "toJSONString(body)"
		if strings.ToLower(f) != "body" {
			var err error
			if e, err = eventField(f, false); err != nil {
				return "", nil, err
			}
		}
		sel = append(sel, e+" AS f"+strconv.Itoa(i))
	}
	where := b.timeWhere(rng, offset)
	if len(env) > 0 {
		where = append(where, b.envWhere(env))
	}
	if q.Where != nil {
		w, err := b.expr(q.Where)
		if err != nil {
			return "", nil, err
		}
		where = append(where, "("+w+")")
	}
	return "SELECT " + strings.Join(sel, ", ") + " FROM oop.events WHERE " + strings.Join(where, " AND ") +
		" ORDER BY timestamp DESC LIMIT " + strconv.Itoa(q.limit()), b.params, nil
}
