// Package oql is the simple query language of dashboards for logs and
// business events (metrics keep PromQL). It reads like NRQL:
//
//	count() FROM logs WHERE service = 'checkout' AND level = 'error' BY service TIMESERIES 5m
//	sum(amount), avg(amount) FROM events WHERE type = 'checkout.completed' BY country LIMIT 10
//
// Grammar (keywords are case-insensitive, SELECT is optional, FACET is BY):
//
//	query  := [SELECT] agg {"," agg} FROM (logs|events) [WHERE expr]
//	          [(BY|FACET) field {"," field}] [TIMESERIES [duration]] [LIMIT n]
//	agg    := (count|sum|avg|min|max|uniq|p50|p75|p90|p95|p99) "(" [field|"*"] ")" [AS name]
//	expr   := and {OR and};  and := not {AND not};  not := NOT not | "(" expr ")" | cond
//	cond   := field (= | != | > | >= | < | <= | ~ | !~) value | field [NOT] IN "(" value {"," value} ")"
//	value  := 'text' | "text" | number | true | false
//
// Advanced functions (module analytics; the API refuses them while it is off):
//
//	agg      += percentage "(" count() "," WHERE expr ")"   share of the rows matching expr, 0..100
//	          | filter "(" agg "," WHERE expr ")"            agg over the rows matching expr only
//	          | funnel "(" field "," WHERE expr [AS name] {"," WHERE expr [AS name]} ")"
//	query    += ... [TIMESERIES] [COMPARE WITH n (minutes|hours|days|weeks) AGO] [LIMIT n]
//
// funnel() counts the distinct values of field (a user, a session) that did
// step 1, then step 1 and step 2 in that order, and so on (ClickHouse
// windowFunnel over the range); it is the only aggregation of its query and
// reads events. COMPARE WITH runs the same query over the range shifted back
// and returns both.
//
// "~" is "contains" (case-insensitive for events). A query compiles to LogsQL
// (VictoriaLogs) or to ClickHouse SQL over oop.events. Values never enter the
// generated text unescaped: LogsQL gets quoted literals, ClickHouse gets bound
// query parameters, and field names are checked against a strict pattern.
package oql

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
)

const (
	MaxQuery = 2000
	MaxAggs  = 4
	MaxBy    = 2
	MaxLimit = 1000
	MaxConds = 30
	// MaxFunnel is the number of steps a funnel() can have.
	MaxFunnel = 10
)

// Source is what a query reads.
type Source string

const (
	Logs   Source = "logs"
	Events Source = "events"
	// Spans are the account's traces (VictoriaTraces), queried like logs.
	Spans Source = "spans"
)

// Agg is one aggregation of the SELECT list.
type Agg struct {
	Fn    string // count, sum, avg, min, max, uniq, p50..p99
	Field string // empty for count()
	Alias string
	Cond  *Expr // filter(agg, WHERE cond) and percentage(count(), WHERE cond)
	Pct   bool  // percentage(): 100 * rows matching Cond / all rows
}

// Funnel is funnel(field, WHERE step1, WHERE step2, ...).
type Funnel struct {
	Field string
	Steps []FunnelStep
}

// FunnelStep is one step of a funnel.
type FunnelStep struct {
	Name  string
	Where *Expr
}

// Label is how a column of this aggregation is shown.
func (a Agg) Label() string {
	if a.Alias != "" {
		return a.Alias
	}
	in := a.Fn + "(" + a.Field + ")"
	switch {
	case a.Pct:
		return "percentage(" + in + ")"
	case a.Cond != nil:
		return "filter(" + in + ")"
	}
	return in
}

// Cond is one comparison; Expr nodes combine them.
type Cond struct {
	Field  string
	Op     string // = != > >= < <= ~ !~ in notin
	Values []Value
}

// Value is a literal: text or number.
type Value struct {
	Text   string
	Num    float64
	IsNum  bool
	IsBool bool
}

// Expr is a boolean tree: exactly one of Cond, And, Or, Not is set.
type Expr struct {
	Cond *Cond
	And  []*Expr
	Or   []*Expr
	Not  *Expr
}

// Query is a parsed query.
type Query struct {
	Aggs       []Agg
	Source     Source
	Where      *Expr
	By         []string
	TimeSeries bool
	Step       time.Duration // 0 = automatic
	Limit      int
	Funnel     *Funnel       // funnel(...): the only aggregation of the query
	Compare    time.Duration // COMPARE WITH ... AGO: 0 = none
	// Items are the visible columns when the query uses arithmetic or
	// rate(); nil when every column is one aggregation (Aggs).
	Items []Item
	// Fields (or Star) make a raw rows query: no aggregation, the newest
	// matching rows with these columns.
	Fields []string
	Star   bool
}

// Advanced reports whether the query uses the functions of the analytics
// module (funnel, percentage, filter, COMPARE WITH).
func (q *Query) Advanced() bool {
	if q.Funnel != nil || q.Compare > 0 {
		return true
	}
	for _, a := range q.Aggs {
		if a.Pct || a.Cond != nil {
			return true
		}
	}
	return false
}

var (
	fieldRe = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z0-9_\-]+)*$`)
	aggFns  = map[string]bool{"count": true, "sum": true, "avg": true, "min": true, "max": true, "uniq": true,
		"p50": true, "p75": true, "p90": true, "p95": true, "p99": true}
	// Synonyms people bring from NRQL and SQL.
	fnAlias = map[string]string{"average": "avg", "uniquecount": "uniq", "count_distinct": "uniq", "median": "p50"}
)

// ---- lexer -------------------------------------------------------------------

type tok struct {
	kind string // ident, num, str, op, punct, eof
	text string
	pos  int
}

func lex(s string) ([]tok, error) {
	var out []tok
	i := 0
	for i < len(s) {
		c := rune(s[i])
		switch {
		case unicode.IsSpace(c):
			i++
		case c == '\'' || c == '"':
			q := s[i]
			j := i + 1
			var b strings.Builder
			for {
				if j >= len(s) {
					return nil, fmt.Errorf("position %d: text without a closing quote", i+1)
				}
				if s[j] == '\\' && j+1 < len(s) {
					b.WriteByte(s[j+1])
					j += 2
					continue
				}
				if s[j] == q {
					break
				}
				b.WriteByte(s[j])
				j++
			}
			out = append(out, tok{"str", b.String(), i})
			i = j + 1
		case unicode.IsDigit(c) || (c == '-' && i+1 < len(s) && unicode.IsDigit(rune(s[i+1])) && (len(out) == 0 || out[len(out)-1].kind == "op" || out[len(out)-1].text == "(" || out[len(out)-1].text == ",")):
			j := i + 1
			for j < len(s) && (unicode.IsDigit(rune(s[j])) || s[j] == '.') {
				j++
			}
			// A duration like 5m or 1h right after a number.
			for j < len(s) && unicode.IsLetter(rune(s[j])) {
				j++
			}
			out = append(out, tok{"num", s[i:j], i})
			i = j
		case unicode.IsLetter(c) || c == '_':
			j := i + 1
			for j < len(s) && (unicode.IsLetter(rune(s[j])) || unicode.IsDigit(rune(s[j])) || s[j] == '_' || s[j] == '.' || s[j] == '-') {
				j++
			}
			out = append(out, tok{"ident", s[i:j], i})
			i = j
		case strings.ContainsRune("(),*+-/", c):
			out = append(out, tok{"punct", string(c), i})
			i++
		default:
			for _, op := range []string{"!=", "<>", ">=", "<=", "!~", "=", ">", "<", "~"} {
				if strings.HasPrefix(s[i:], op) {
					if op == "<>" {
						op = "!="
					}
					out = append(out, tok{"op", op, i})
					i += len(op)
					goto next
				}
			}
			return nil, fmt.Errorf("position %d: unexpected character %q", i+1, c)
		next:
		}
	}
	return append(out, tok{"eof", "", len(s)}), nil
}

// ---- parser ------------------------------------------------------------------

type parser struct {
	t     []tok
	i     int
	conds int
	// noAlias leaves AS to the column (selectList): sum(a) / count() AS x.
	noAlias bool
}

func (p *parser) peek() tok { return p.t[p.i] }
func (p *parser) next() tok { t := p.t[p.i]; p.i++; return t }
func (p *parser) kw(w string) bool {
	t := p.peek()
	return t.kind == "ident" && strings.EqualFold(t.text, w)
}
func (p *parser) accept(w string) bool {
	if p.kw(w) {
		p.i++
		return true
	}
	return false
}
func (p *parser) punct(c string) bool {
	if t := p.peek(); t.kind == "punct" && t.text == c {
		p.i++
		return true
	}
	return false
}
func (p *parser) errf(format string, a ...any) error {
	return fmt.Errorf("position %d: %s", p.peek().pos+1, fmt.Sprintf(format, a...))
}

var keywords = map[string]bool{"select": true, "from": true, "where": true, "by": true, "facet": true, "timeseries": true,
	"limit": true, "and": true, "or": true, "not": true, "in": true, "as": true}

func (p *parser) field() (string, error) {
	t := p.peek()
	if t.kind != "ident" || keywords[strings.ToLower(t.text)] {
		return "", p.errf("expected a field name")
	}
	if !fieldRe.MatchString(t.text) || len(t.text) > 200 {
		return "", p.errf("invalid field name %q", t.text)
	}
	p.i++
	return t.text, nil
}

// Parse reads a query.
func Parse(s string) (*Query, error) {
	s = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(s), ";"))
	if s == "" {
		return nil, fmt.Errorf("the query is empty: try count() FROM logs TIMESERIES")
	}
	if len(s) > MaxQuery {
		return nil, fmt.Errorf("the query is longer than %d characters", MaxQuery)
	}
	toks, err := lex(s)
	if err != nil {
		return nil, err
	}
	p := &parser{t: toks}
	q := &Query{}
	p.accept("select")
	if p.isRowsQuery() {
		if err := p.fieldList(q); err != nil {
			return nil, err
		}
	} else if err := p.selectList(q); err != nil {
		return nil, err
	}
	if !p.accept("from") {
		return nil, p.errf("expected FROM logs, FROM spans or FROM events")
	}
	src := p.next()
	switch strings.ToLower(src.text) {
	case "logs", "log":
		q.Source = Logs
	case "events", "event":
		q.Source = Events
	case "spans", "span", "traces", "trace":
		q.Source = Spans
	default:
		return nil, fmt.Errorf("position %d: FROM takes logs, spans or events (metrics use PromQL)", src.pos+1)
	}
	if p.accept("where") {
		if q.Where, err = p.or(); err != nil {
			return nil, err
		}
	}
	if p.accept("by") || p.accept("facet") {
		for {
			f, err := p.field()
			if err != nil {
				return nil, err
			}
			q.By = append(q.By, f)
			if len(q.By) > MaxBy {
				return nil, fmt.Errorf("at most %d fields in BY", MaxBy)
			}
			if !p.punct(",") {
				break
			}
		}
	}
	if p.accept("timeseries") {
		q.TimeSeries = true
		if t := p.peek(); t.kind == "num" {
			d, err := parseDuration(t.text)
			if err != nil {
				return nil, p.errf("%v", err)
			}
			q.Step = d
			p.i++
		} else {
			p.accept("auto")
		}
	}
	if p.accept("compare") {
		if !p.accept("with") {
			return nil, p.errf("expected COMPARE WITH 1 day AGO")
		}
		d, err := p.ago()
		if err != nil {
			return nil, err
		}
		q.Compare = d
	}
	if p.accept("limit") {
		t := p.next()
		n, err := strconv.Atoi(t.text)
		if t.kind != "num" || err != nil || n < 1 || n > MaxLimit {
			return nil, fmt.Errorf("position %d: LIMIT takes a number from 1 to %d", t.pos+1, MaxLimit)
		}
		q.Limit = n
	}
	if t := p.peek(); t.kind != "eof" {
		return nil, p.errf("unexpected %q (clauses go in this order: FROM, WHERE, BY, TIMESERIES, COMPARE WITH, LIMIT)", t.text)
	}
	if q.Rows() && (len(q.By) > 0 || q.TimeSeries || q.Compare > 0) {
		return nil, fmt.Errorf("a list of rows (fields instead of aggregations) takes no BY, TIMESERIES or COMPARE WITH")
	}
	if q.Funnel != nil {
		switch {
		case q.Source != Events:
			return nil, fmt.Errorf("funnel() reads events: use FROM events")
		case len(q.By) > 0 || q.TimeSeries || q.Compare > 0:
			return nil, fmt.Errorf("funnel() takes no BY, TIMESERIES or COMPARE WITH")
		}
	}
	return q, nil
}

// selectList reads the aggregations of a query: funnel(...) alone, or up to
// MaxAggs columns, each an aggregation or arithmetic over aggregations.
func (p *parser) selectList(q *Query) error {
	var items []Item
	math := false
	p.noAlias = true
	defer func() { p.noAlias = false }()
	for {
		if p.kw("funnel") && p.t[p.i+1].text == "(" {
			if len(q.Aggs) > 0 || q.Funnel != nil {
				return p.errf("funnel() is the only aggregation of its query")
			}
			f, err := p.funnel()
			if err != nil {
				return err
			}
			q.Funnel = f
			if p.kw("from") {
				return nil
			}
			return p.errf("funnel() is the only aggregation of its query: expected FROM events")
		}
		m, err := p.mathItem(q)
		if err != nil {
			return err
		}
		it := Item{Expr: m, Label: m.String()}
		if p.accept("as") {
			t := p.next()
			if (t.kind != "ident" && t.kind != "str") || t.text == "" || len(t.text) > 60 {
				return fmt.Errorf("position %d: AS takes a name", t.pos+1)
			}
			it.Label = t.text
			if m.Op == "" && m.Agg >= 0 {
				q.Aggs[m.Agg].Alias = t.text
			}
		}
		if m.Op != "" || m.Agg < 0 {
			math = true
		} else {
			a := q.Aggs[m.Agg]
			it.Count = a.Fn == "count" && a.Cond == nil
		}
		items = append(items, it)
		if len(items) > MaxAggs {
			return fmt.Errorf("at most %d aggregations", MaxAggs)
		}
		if !p.punct(",") {
			break
		}
	}
	if math {
		q.Items = items
	}
	return nil
}

// funnel reads funnel(field, WHERE a [AS name], WHERE b [AS name], ...).
func (p *parser) funnel() (*Funnel, error) {
	p.i += 2 // funnel (
	f, err := p.field()
	if err != nil {
		return nil, err
	}
	fn := &Funnel{Field: f}
	for p.punct(",") {
		if !p.accept("where") {
			return nil, p.errf("each funnel step is WHERE condition, e.g. WHERE type = 'signup'")
		}
		e, err := p.or()
		if err != nil {
			return nil, err
		}
		st := FunnelStep{Where: e, Name: fmt.Sprintf("Step %d", len(fn.Steps)+1)}
		if p.accept("as") {
			t := p.next()
			if (t.kind != "ident" && t.kind != "str") || t.text == "" || len(t.text) > 60 {
				return nil, fmt.Errorf("position %d: AS takes a name", t.pos+1)
			}
			st.Name = t.text
		}
		fn.Steps = append(fn.Steps, st)
		if len(fn.Steps) > MaxFunnel {
			return nil, fmt.Errorf("at most %d funnel steps", MaxFunnel)
		}
	}
	if !p.punct(")") {
		return nil, p.errf("expected , WHERE ... or ) in funnel()")
	}
	if len(fn.Steps) < 2 {
		return nil, fmt.Errorf("funnel() needs at least two steps: funnel(user, WHERE type = 'a', WHERE type = 'b')")
	}
	return fn, nil
}

// ago reads "1 day ago", "2 hours ago", "1w ago" after COMPARE WITH.
func (p *parser) ago() (time.Duration, error) {
	t := p.next()
	if t.kind != "num" {
		return 0, fmt.Errorf("position %d: COMPARE WITH takes a period, e.g. 1 day AGO", t.pos+1)
	}
	m := regexp.MustCompile(`^(\d+)([a-z]*)$`).FindStringSubmatch(strings.ToLower(t.text))
	if m == nil {
		return 0, fmt.Errorf("position %d: invalid period %q", t.pos+1, t.text)
	}
	unit := m[2]
	if unit == "" {
		u := p.next()
		unit = strings.ToLower(u.text)
	}
	per := map[string]time.Duration{"m": time.Minute, "min": time.Minute, "minute": time.Minute, "minutes": time.Minute,
		"h": time.Hour, "hour": time.Hour, "hours": time.Hour, "d": 24 * time.Hour, "day": 24 * time.Hour, "days": 24 * time.Hour,
		"w": 7 * 24 * time.Hour, "week": 7 * 24 * time.Hour, "weeks": 7 * 24 * time.Hour}[unit]
	if per == 0 {
		return 0, p.errf("COMPARE WITH takes minutes, hours, days or weeks")
	}
	n, _ := strconv.Atoi(m[1])
	d := time.Duration(n) * per
	if d < time.Minute || d > 30*24*time.Hour {
		return 0, p.errf("COMPARE WITH goes from 1 minute to 30 days ago")
	}
	if !p.accept("ago") {
		return 0, p.errf("expected AGO")
	}
	return d, nil
}

func (p *parser) agg() (Agg, error) {
	if p.kw("percentage") || p.kw("filter") {
		return p.wrapped()
	}
	t := p.next()
	name := strings.ToLower(t.text)
	if a, ok := fnAlias[name]; ok {
		name = a
	}
	if t.kind != "ident" || !aggFns[name] {
		return Agg{}, fmt.Errorf("position %d: expected an aggregation: count(), sum(field), avg, min, max, uniq, p50, p90, p95, p99", t.pos+1)
	}
	if !p.punct("(") {
		return Agg{}, p.errf("expected ( after %s", name)
	}
	a := Agg{Fn: name}
	if !p.punct(")") {
		if p.punct("*") {
			if name != "count" {
				return Agg{}, fmt.Errorf("%s(*) needs a field, e.g. %s(amount)", name, name)
			}
		} else {
			f, err := p.field()
			if err != nil {
				return Agg{}, err
			}
			a.Field = f
		}
		if !p.punct(")") {
			return Agg{}, p.errf("expected )")
		}
	}
	if name != "count" && a.Field == "" {
		return Agg{}, fmt.Errorf("%s() needs a field, e.g. %s(amount)", name, name)
	}
	if !p.noAlias && p.accept("as") {
		t := p.next()
		if (t.kind != "ident" && t.kind != "str") || t.text == "" || len(t.text) > 60 {
			return Agg{}, fmt.Errorf("position %d: AS takes a name", t.pos+1)
		}
		a.Alias = t.text
	}
	return a, nil
}

// wrapped reads percentage(count(), WHERE c) and filter(agg, WHERE c).
func (p *parser) wrapped() (Agg, error) {
	fn := strings.ToLower(p.next().text)
	if !p.punct("(") {
		return Agg{}, p.errf("expected ( after %s", fn)
	}
	if p.kw("percentage") || p.kw("filter") {
		return Agg{}, p.errf("%s() cannot wrap another percentage() or filter()", fn)
	}
	in, err := p.agg()
	if err != nil {
		return Agg{}, err
	}
	if in.Alias != "" {
		return Agg{}, fmt.Errorf("put AS after %s(...), not inside it", fn)
	}
	if fn == "percentage" && in.Fn != "count" {
		return Agg{}, fmt.Errorf("percentage() takes count(): percentage(count(), WHERE level = 'error')")
	}
	if !p.punct(",") || !p.accept("where") {
		return Agg{}, p.errf("%s() needs a condition: %s(count(), WHERE ...)", fn, fn)
	}
	if in.Cond, err = p.or(); err != nil {
		return Agg{}, err
	}
	in.Pct = fn == "percentage"
	if !p.punct(")") {
		return Agg{}, p.errf("expected ) to close %s()", fn)
	}
	if !p.noAlias && p.accept("as") {
		t := p.next()
		if (t.kind != "ident" && t.kind != "str") || t.text == "" || len(t.text) > 60 {
			return Agg{}, fmt.Errorf("position %d: AS takes a name", t.pos+1)
		}
		in.Alias = t.text
	}
	return in, nil
}

func (p *parser) or() (*Expr, error) {
	l, err := p.and()
	if err != nil {
		return nil, err
	}
	if !p.kw("or") {
		return l, nil
	}
	e := &Expr{Or: []*Expr{l}}
	for p.accept("or") {
		r, err := p.and()
		if err != nil {
			return nil, err
		}
		e.Or = append(e.Or, r)
	}
	return e, nil
}

func (p *parser) and() (*Expr, error) {
	l, err := p.not()
	if err != nil {
		return nil, err
	}
	if !p.kw("and") {
		return l, nil
	}
	e := &Expr{And: []*Expr{l}}
	for p.accept("and") {
		r, err := p.not()
		if err != nil {
			return nil, err
		}
		e.And = append(e.And, r)
	}
	return e, nil
}

func (p *parser) not() (*Expr, error) {
	if p.accept("not") {
		in, err := p.not()
		if err != nil {
			return nil, err
		}
		return &Expr{Not: in}, nil
	}
	if p.punct("(") {
		e, err := p.or()
		if err != nil {
			return nil, err
		}
		if !p.punct(")") {
			return nil, p.errf("expected )")
		}
		return e, nil
	}
	c, err := p.cond()
	if err != nil {
		return nil, err
	}
	return &Expr{Cond: c}, nil
}

func (p *parser) cond() (*Cond, error) {
	if p.conds++; p.conds > MaxConds {
		return nil, fmt.Errorf("at most %d conditions", MaxConds)
	}
	f, err := p.field()
	if err != nil {
		return nil, err
	}
	c := &Cond{Field: f}
	neg := p.accept("not")
	if p.accept("in") {
		c.Op = "in"
		if neg {
			c.Op = "notin"
		}
		if !p.punct("(") {
			return nil, p.errf("expected ( after IN")
		}
		for {
			v, err := p.value()
			if err != nil {
				return nil, err
			}
			c.Values = append(c.Values, v)
			if len(c.Values) > 50 {
				return nil, fmt.Errorf("at most 50 values in IN")
			}
			if !p.punct(",") {
				break
			}
		}
		if !p.punct(")") {
			return nil, p.errf("expected ) to close IN")
		}
		return c, nil
	}
	if neg {
		return nil, p.errf("expected IN after NOT")
	}
	t := p.next()
	if t.kind != "op" {
		return nil, fmt.Errorf("position %d: expected a comparison (= != > >= < <= ~ !~ IN) after %s", t.pos+1, f)
	}
	c.Op = t.text
	v, err := p.value()
	if err != nil {
		return nil, err
	}
	if (c.Op == ">" || c.Op == ">=" || c.Op == "<" || c.Op == "<=") && !v.IsNum {
		return nil, fmt.Errorf("%s %s needs a number", f, c.Op)
	}
	c.Values = []Value{v}
	return c, nil
}

func (p *parser) value() (Value, error) {
	t := p.next()
	switch t.kind {
	case "str":
		if len(t.text) > 500 {
			return Value{}, fmt.Errorf("position %d: text longer than 500 characters", t.pos+1)
		}
		return Value{Text: t.text}, nil
	case "num":
		n, err := strconv.ParseFloat(t.text, 64)
		if err != nil {
			return Value{}, fmt.Errorf("position %d: invalid number %q", t.pos+1, t.text)
		}
		return Value{Text: t.text, Num: n, IsNum: true}, nil
	case "ident":
		if l := strings.ToLower(t.text); l == "true" || l == "false" {
			return Value{Text: l, IsBool: true}, nil
		}
	}
	return Value{}, fmt.Errorf("position %d: expected a value in quotes, a number, true or false", t.pos+1)
}

func parseDuration(s string) (time.Duration, error) {
	m := regexp.MustCompile(`^(\d+)(s|m|h|d)$`).FindStringSubmatch(strings.ToLower(s))
	if m == nil {
		return 0, fmt.Errorf("TIMESERIES takes a step like 1m, 5m, 1h")
	}
	n, _ := strconv.Atoi(m[1])
	d := time.Duration(n) * map[string]time.Duration{"s": time.Second, "m": time.Minute, "h": time.Hour, "d": 24 * time.Hour}[m[2]]
	if d < time.Minute || d > 24*time.Hour {
		return 0, fmt.Errorf("the TIMESERIES step goes from 1m to 1d")
	}
	return d, nil
}

// StepFor is the bucket of a time series over rng: the query's own step, or
// about 60 points, never under one minute.
func (q *Query) StepFor(rng time.Duration) time.Duration {
	if q.Step > 0 {
		// Never more than 1440 buckets.
		if rng/q.Step > 1440 {
			return (rng / 1440).Round(time.Minute)
		}
		return q.Step
	}
	st := (rng / 60).Truncate(time.Minute)
	if st < time.Minute {
		st = time.Minute
	}
	return st
}
