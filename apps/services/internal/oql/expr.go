package oql

import (
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Math between aggregations, rate() and raw rows (layer 0, no store access).
//
//	sum(amount) / count() AS ticket FROM events BY country
//	100 * count() / uniq(user_id) FROM events
//	rate(count(), 1 minute) FROM spans WHERE error = true BY service TIMESERIES
//	message, service, level FROM logs WHERE level = 'error' LIMIT 50
//	* FROM spans WHERE duration > 1000 LIMIT 20
//
// Every aggregation inside an expression is compiled as a plain column of the
// store query (a0, a1, ...); the arithmetic runs on the answered rows, so the
// same code serves LogsQL and ClickHouse and nothing user-written reaches the
// generated text.

const (
	// MaxLeaves is the number of aggregations a query may compute when it
	// uses arithmetic (each visible column is at most MaxAggs).
	MaxLeaves = 8
	// MaxFields is the number of columns of a raw rows query.
	MaxFields = 12
)

// Math is an arithmetic tree over the aggregations of a query: a leaf is an
// aggregation (Agg >= 0) or a number; Rate divides its operand by the bucket
// measured in Per (rate(count(), 1 minute)).
type Math struct {
	Op   string // "" (leaf), + - * / or rate
	L, R *Math
	Agg  int // index in Query.Aggs, -1 for a number
	Num  float64
	Per  time.Duration // rate: the unit
	text string
}

// Item is one visible column of a query that uses arithmetic.
type Item struct {
	Label string
	Expr  *Math
	// Count is true when the item is a plain count(): empty buckets are 0.
	Count bool
}

// Eval computes the item over one answered row. bucket is the time each row
// covers (the step of a time series, the range of a table) for rate().
// It answers NaN when an operand is missing or a division is by zero.
func (m *Math) Eval(val func(agg int) float64, bucket time.Duration) float64 {
	switch m.Op {
	case "":
		if m.Agg < 0 {
			return m.Num
		}
		return val(m.Agg)
	case "rate":
		if bucket <= 0 || m.Per <= 0 {
			return math.NaN()
		}
		return m.L.Eval(val, bucket) / (float64(bucket) / float64(m.Per))
	}
	l, r := m.L.Eval(val, bucket), m.R.Eval(val, bucket)
	switch m.Op {
	case "+":
		return l + r
	case "-":
		return l - r
	case "*":
		return l * r
	}
	if r == 0 {
		return math.NaN()
	}
	return l / r
}

// String renders the expression for a column label.
func (m *Math) String() string { return m.text }

// mathItem reads item := term {(+|-) term}.
func (p *parser) mathItem(q *Query) (*Math, error) {
	l, err := p.mathTerm(q)
	if err != nil {
		return nil, err
	}
	for {
		var op string
		switch {
		case p.punct("+"):
			op = "+"
		case p.punct("-"):
			op = "-"
		default:
			return l, nil
		}
		r, err := p.mathTerm(q)
		if err != nil {
			return nil, err
		}
		l = &Math{Op: op, L: l, R: r, Agg: -1, text: l.text + " " + op + " " + r.text}
	}
}

// mathTerm reads term := factor {(*|/) factor}.
func (p *parser) mathTerm(q *Query) (*Math, error) {
	l, err := p.mathFactor(q)
	if err != nil {
		return nil, err
	}
	for {
		var op string
		switch {
		case p.punct("*"):
			op = "*"
		case p.punct("/"):
			op = "/"
		default:
			return l, nil
		}
		r, err := p.mathFactor(q)
		if err != nil {
			return nil, err
		}
		l = &Math{Op: op, L: l, R: r, Agg: -1, text: l.text + " " + op + " " + r.text}
	}
}

// mathFactor reads a number, a parenthesis, rate(agg, period) or an aggregation.
func (p *parser) mathFactor(q *Query) (*Math, error) {
	t := p.peek()
	switch {
	case t.kind == "num":
		p.i++
		n, err := strconv.ParseFloat(t.text, 64)
		if err != nil {
			return nil, fmt.Errorf("position %d: %q is not a number", t.pos+1, t.text)
		}
		return &Math{Agg: -1, Num: n, text: t.text}, nil
	case t.kind == "punct" && t.text == "(":
		p.i++
		in, err := p.mathItem(q)
		if err != nil {
			return nil, err
		}
		if !p.punct(")") {
			return nil, p.errf("expected ) to close the parenthesis")
		}
		return &Math{Op: in.Op, L: in.L, R: in.R, Agg: in.Agg, Num: in.Num, Per: in.Per, text: "(" + in.text + ")"}, nil
	case p.kw("rate") && p.t[p.i+1].text == "(":
		p.i += 2
		in, err := p.mathItem(q)
		if err != nil {
			return nil, err
		}
		if !p.punct(",") {
			return nil, p.errf("rate() takes a period: rate(count(), 1 minute)")
		}
		per, err := p.period()
		if err != nil {
			return nil, err
		}
		if !p.punct(")") {
			return nil, p.errf("expected ) to close rate()")
		}
		return &Math{Op: "rate", L: in, Agg: -1, Per: per, text: "rate(" + in.text + ", " + periodText(per) + ")"}, nil
	}
	// AS is read by selectList for the whole column (p.noAlias).
	a, err := p.agg()
	if err != nil {
		return nil, err
	}
	q.Aggs = append(q.Aggs, a)
	if len(q.Aggs) > MaxLeaves {
		return nil, fmt.Errorf("at most %d aggregations in a query", MaxLeaves)
	}
	return &Math{Agg: len(q.Aggs) - 1, text: a.Label()}, nil
}

// period reads "1 minute", "5 minutes", "1s", "1h" (rate units).
func (p *parser) period() (time.Duration, error) {
	t := p.next()
	if t.kind != "num" {
		return 0, fmt.Errorf("position %d: expected a period such as 1 minute", t.pos+1)
	}
	m := regexp.MustCompile(`^(\d+)([a-z]*)$`).FindStringSubmatch(strings.ToLower(t.text))
	if m == nil {
		return 0, fmt.Errorf("position %d: invalid period %q", t.pos+1, t.text)
	}
	unit := m[2]
	if unit == "" {
		unit = strings.ToLower(p.next().text)
	}
	per := map[string]time.Duration{"s": time.Second, "sec": time.Second, "second": time.Second, "seconds": time.Second,
		"m": time.Minute, "min": time.Minute, "minute": time.Minute, "minutes": time.Minute,
		"h": time.Hour, "hour": time.Hour, "hours": time.Hour, "d": 24 * time.Hour, "day": 24 * time.Hour, "days": 24 * time.Hour}[unit]
	n, _ := strconv.Atoi(m[1])
	if per == 0 || n < 1 {
		return 0, p.errf("rate() takes seconds, minutes, hours or days")
	}
	return time.Duration(n) * per, nil
}

func periodText(d time.Duration) string {
	switch {
	case d%(24*time.Hour) == 0:
		return strconv.Itoa(int(d/(24*time.Hour))) + "d"
	case d%time.Hour == 0:
		return strconv.Itoa(int(d/time.Hour)) + "h"
	case d%time.Minute == 0:
		return strconv.Itoa(int(d/time.Minute)) + "m"
	}
	return strconv.Itoa(int(d/time.Second)) + "s"
}

// fieldList reads the columns of a raw rows query: * or field {, field}.
func (p *parser) fieldList(q *Query) error {
	if p.punct("*") {
		q.Star = true
		return nil
	}
	for {
		f, err := p.field()
		if err != nil {
			return err
		}
		q.Fields = append(q.Fields, f)
		if len(q.Fields) > MaxFields {
			return fmt.Errorf("at most %d fields in a list of rows", MaxFields)
		}
		if !p.punct(",") {
			return nil
		}
	}
}

// isRowsQuery reports whether the SELECT list names fields (or *) instead of
// aggregations: message, service FROM logs.
func (p *parser) isRowsQuery() bool {
	t := p.peek()
	if t.kind == "punct" && t.text == "*" {
		return true
	}
	if t.kind != "ident" || keywords[strings.ToLower(t.text)] {
		return false
	}
	nx := p.t[p.i+1]
	return nx.kind != "punct" || nx.text != "("
}

// Rows reports whether the query lists rows instead of aggregating them.
func (q *Query) Rows() bool { return q.Star || len(q.Fields) > 0 }

// RowColumns are the columns a raw rows query answers: the time first, then
// the named fields, or the default set of the source for *.
func (q *Query) RowColumns() []string {
	if !q.Star {
		return q.Fields
	}
	switch q.Source {
	case Spans:
		return []string{"service", "name", "duration", "error", "trace_id"}
	case Events:
		return []string{"type", "env", "body"}
	}
	return []string{"service", "level", "message"}
}
