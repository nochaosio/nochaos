package oql

import (
	"math"
	"strings"
	"testing"
	"time"
)

func TestSpansCompileToLogsQL(t *testing.T) {
	q := mustParse(t, "count() AS calls, p95(duration) FROM spans WHERE service = 'checkout' AND error = true AND duration > 250 AND kind = 'server' BY name TIMESERIES 5m")
	if q.Source != Spans {
		t.Fatalf("source %s", q.Source)
	}
	s, err := q.Logs(time.Hour, []string{"prod"})
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		`span_id:* AND (`,
		`"resource_attr:service.name":="checkout"`,
		`status_code:="2"`,
		`duration:>250000000`, // milliseconds become the stored nanoseconds
		`kind:="2"`,
		`"resource_attr:deployment.environment.name":="prod"`,
		`| math (duration / 1000000) as duration_ms | stats by (_time:5m, name)`,
		`count() as a0, quantile(0.95, duration_ms) as a1`,
		`| rename name as g0`,
	} {
		if !strings.Contains(s, want) {
			t.Errorf("missing %q in\n%s", want, s)
		}
	}
	for _, alias := range []string{"FROM traces", "FROM trace", "FROM span"} {
		if mustParse(t, "count() "+alias).Source != Spans {
			t.Errorf("%s should read spans", alias)
		}
	}
}

func TestSpanFields(t *testing.T) {
	cases := map[string]string{
		"service":            "resource_attr:service.name",
		"resource.host.name": "resource_attr:host.name",
		"http.route":         "span_attr:http.route",
		"name":               "name",
		"duration":           "duration_ms",
		"trace_id":           "trace_id",
	}
	for in, want := range cases {
		if got := spanField(in); got != want {
			t.Errorf("%s: %s, want %s", in, got, want)
		}
	}
	q := mustParse(t, "count() FROM spans WHERE error = false AND status != 'ok' AND NOT kind IN ('client', 'producer')")
	s, err := q.Logs(time.Hour, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`-status_code:="2"`, `-status_code:="1"`, `kind:in("3","4")`} {
		if !strings.Contains(s, want) {
			t.Errorf("missing %q in %s", want, s)
		}
	}
	for _, bad := range []string{"count() FROM spans WHERE error = 'maybe'", "count() FROM spans WHERE duration > 'slow'", "count() FROM spans WHERE error > 1"} {
		q, err := Parse(bad)
		if err == nil {
			_, err = q.Logs(time.Hour, nil)
		}
		if err == nil {
			t.Errorf("%s: accepted", bad)
		}
	}
}

func TestMathBetweenAggregations(t *testing.T) {
	q := mustParse(t, "sum(amount) / count() AS ticket, 100 * (count() - uniq(user_id)) / count() FROM events BY country")
	if len(q.Items) != 2 || len(q.Aggs) != 5 {
		t.Fatalf("items %d aggs %d", len(q.Items), len(q.Aggs))
	}
	if q.Items[0].Label != "ticket" || q.Items[1].Label != "100 * (count() - uniq(user_id)) / count()" {
		t.Fatalf("labels: %q %q", q.Items[0].Label, q.Items[1].Label)
	}
	vals := []float64{100, 4, 4, 3, 4}
	get := func(i int) float64 { return vals[i] }
	if v := q.Items[0].Expr.Eval(get, time.Hour); v != 25 {
		t.Fatalf("ticket %v", v)
	}
	if v := q.Items[1].Expr.Eval(get, time.Hour); v != 25 {
		t.Fatalf("share %v", v)
	}
	// Every aggregation is a plain column: the arithmetic never reaches SQL.
	sql, _, err := q.Events(time.Hour, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(sql, "count() AS a1") || !strings.Contains(sql, "uniq(toString(body.user_id)) AS a3") || strings.Contains(sql, "/") {
		t.Fatalf("sql: %s", sql)
	}
	zero := q.Items[0].Expr.Eval(func(i int) float64 { return 0 }, time.Hour)
	if !math.IsNaN(zero) {
		t.Fatalf("division by zero should be NaN, got %v", zero)
	}
}

func TestPlainQueriesKeepTheirShape(t *testing.T) {
	q := mustParse(t, "count() AS errors, avg(amount) FROM events")
	if q.Items != nil || q.Aggs[0].Alias != "errors" {
		t.Fatalf("plain aggregations need no items: %+v", q)
	}
	if mustParse(t, "count() FROM logs").Items != nil {
		t.Fatal("count() alone has no items")
	}
	if mustParse(t, "count() * 1 FROM logs").Items == nil {
		t.Fatal("arithmetic needs items")
	}
}

func TestRate(t *testing.T) {
	q := mustParse(t, "rate(count(), 1 minute) AS rpm FROM spans BY service TIMESERIES 5m")
	if len(q.Items) != 1 || q.Items[0].Label != "rpm" || q.Items[0].Expr.Op != "rate" {
		t.Fatalf("items: %+v", q.Items)
	}
	// 600 spans in a 5 minute bucket are 120 per minute.
	if v := q.Items[0].Expr.Eval(func(int) float64 { return 600 }, 5*time.Minute); v != 120 {
		t.Fatalf("rate %v", v)
	}
	if mustParse(t, "rate(count(), 1s) FROM logs").Items[0].Label != "rate(count(), 1s)" {
		t.Fatal("label")
	}
	for _, bad := range []string{"rate(count()) FROM logs", "rate(count(), 1 fortnight) FROM logs", "rate(count(), 0 minutes) FROM logs"} {
		if _, err := Parse(bad); err == nil {
			t.Errorf("%s: accepted", bad)
		}
	}
}

func TestMathErrors(t *testing.T) {
	for _, bad := range []string{
		"count() / FROM logs",
		"(count() FROM logs",
		"count() AS x / 2 FROM logs",
		"sum(a)+sum(b)+sum(c)+sum(d)+sum(e)+sum(f)+sum(g)+sum(h)+sum(i) FROM events",
		"count(), count(), count(), count(), count() FROM logs",
	} {
		if _, err := Parse(bad); err == nil {
			t.Errorf("%s: accepted", bad)
		}
	}
	// Negative numbers still work in conditions.
	if _, err := Parse("count() FROM events WHERE amount > -5"); err != nil {
		t.Fatal(err)
	}
	if _, err := Parse("count() - 1 FROM logs"); err != nil {
		t.Fatal(err)
	}
}

func TestRowsQueries(t *testing.T) {
	q := mustParse(t, "message, service, level FROM logs WHERE level = 'error' LIMIT 50")
	if !q.Rows() || len(q.Fields) != 3 || q.Aggs != nil {
		t.Fatalf("rows: %+v", q)
	}
	s, err := q.Logs(time.Hour, nil)
	if err != nil {
		t.Fatal(err)
	}
	if s != `level:~"(?i)^(error)$" | sort by (_time desc) | limit 50 | fields _time, _msg, service.name, level` {
		t.Fatalf("logsql: %s", s)
	}
	sp := mustParse(t, "SELECT * FROM spans WHERE duration > 1000")
	if !sp.Star || strings.Join(sp.RowColumns(), ",") != "service,name,duration,error,trace_id" {
		t.Fatalf("star: %v", sp.RowColumns())
	}
	s, _ = sp.Logs(time.Hour, nil)
	if !strings.Contains(s, `| limit 100 | fields _time, "resource_attr:service.name", name, duration_ms, status_code, trace_id`) {
		t.Fatalf("spans rows: %s", s)
	}
	ev := mustParse(t, "type, amount, body FROM events WHERE type = 'checkout.completed' LIMIT 10")
	sql, params, err := ev.Events(time.Hour, []string{"prod"})
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"event_type AS f0", "toString(body.amount) AS f1", "toJSONString(body) AS f2", "ORDER BY timestamp DESC LIMIT 10", "environment = {p0:String}"} {
		if !strings.Contains(sql, want) {
			t.Errorf("missing %q in %s", want, sql)
		}
	}
	if params["p1"] != "checkout.completed" || strings.Contains(sql, "checkout.completed") {
		t.Fatalf("values bound: %v", params)
	}
	for _, bad := range []string{"message FROM logs BY service", "message FROM logs TIMESERIES", "message, count() FROM logs", "message FROM logs LIMIT 5000"} {
		if _, err := Parse(bad); err == nil {
			t.Errorf("%s: accepted", bad)
		}
	}
}
