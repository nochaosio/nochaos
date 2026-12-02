package oql

import (
	"strings"
	"testing"
	"time"
)

func mustParse(t *testing.T, s string) *Query {
	t.Helper()
	q, err := Parse(s)
	if err != nil {
		t.Fatalf("%s: %v", s, err)
	}
	return q
}

func TestParseFullQuery(t *testing.T) {
	q := mustParse(t, "SELECT count(), avg(amount) AS ticket FROM events WHERE type = 'checkout.completed' AND (country IN ('BR','US') OR amount >= 100) FACET country, source TIMESERIES 5m LIMIT 20")
	if q.Source != Events || len(q.Aggs) != 2 || q.Aggs[1].Label() != "ticket" || q.Aggs[0].Label() != "count()" {
		t.Fatalf("aggs/source: %+v", q)
	}
	if len(q.By) != 2 || !q.TimeSeries || q.Step != 5*time.Minute || q.Limit != 20 {
		t.Fatalf("clauses: %+v", q)
	}
	if q.Where == nil || len(q.Where.And) != 2 || len(q.Where.And[1].Or) != 2 {
		t.Fatalf("where tree: %+v", q.Where)
	}
}

func TestParseFriendlyForms(t *testing.T) {
	for _, s := range []string{
		"count() from logs",
		"count(*) FROM logs TIMESERIES",
		"count() FROM logs where level = 'error' by service timeseries auto",
		"p95(amount) FROM events WHERE type != 'deploy'",
		"uniqueCount(order_id) FROM events",
		"average(amount) FROM events WHERE amount > -5",
		"count() FROM logs WHERE NOT level IN ('debug', 'info') AND message ~ 'timeout'",
		"count() FROM logs WHERE service NOT IN ('a') AND message !~ \"health\";",
	} {
		mustParse(t, s)
	}
}

func TestParseErrorsAreHelpful(t *testing.T) {
	for s, want := range map[string]string{
		"":                                         "empty",
		"count() FROM metrics":                     "PromQL",
		"sum() FROM events":                        "needs a field",
		"count() FROM logs WHERE a > 'x'":          "needs a number",
		"count() FROM logs LIMIT 5 BY service":     "order",
		"count() FROM logs WHERE a = 'x":           "closing quote",
		"bogus(x) FROM logs":                       "aggregation",
		"count() FROM logs TIMESERIES 10s":         "1m to 1d",
		"count() FROM logs WHERE a; = 1":           "unexpected character",
		"count() FROM logs BY a, b, c":             "at most 2",
		"count() FROM logs WHERE `x` = 1":          "unexpected character",
		"count() FROM logs WHERE a = 1 LIMIT 5000": "LIMIT",
	} {
		_, err := Parse(s)
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%q: want error containing %q, got %v", s, want, err)
		}
	}
}

func TestLogsCompile(t *testing.T) {
	q := mustParse(t, "count(), p95(duration_ms) FROM logs WHERE service = 'checkout' AND level IN ('error','fatal') AND message ~ 'time\"out.' AND NOT env = 'staging' BY service TIMESERIES 5m")
	got, err := q.Logs(6*time.Hour, []string{"production"})
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		`service.name:="checkout"`,
		`level:~"(?i)^(error|fatal)$"`,
		`_msg:~"(?i)time\"out\\."`,
		`NOT (deployment.environment.name:="staging")`,
		`AND deployment.environment.name:="production"`,
		`| stats by (_time:5m, service.name) count() as a0, quantile(0.95, duration_ms) as a1`,
		`| rename service.name as g0`,
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %s in\n%s", want, got)
		}
	}
	table := mustParse(t, "count() FROM logs WHERE level = 'error' BY service LIMIT 7")
	got, _ = table.Logs(time.Hour, nil)
	if !strings.HasPrefix(got, `level:~"(?i)^(error)$" | stats by (service.name) count() as a0`) || !strings.HasSuffix(got, "| sort by (a0 desc) | limit 7") {
		t.Errorf("table query: %s", got)
	}
	all := mustParse(t, "count() FROM logs")
	if got, _ = all.Logs(time.Hour, nil); got != "* | stats count() as a0" {
		t.Errorf("no filter: %s", got)
	}
}

func TestEventsCompileBindsEveryValue(t *testing.T) {
	q := mustParse(t, "sum(amount), uniq(order_id) FROM events WHERE type = 'checkout.completed' AND amount > 10 AND title ~ \"'; DROP TABLE x --\" BY country TIMESERIES 1h")
	sql, params, err := q.Events(24*time.Hour, []string{"production"})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(sql, "DROP") || strings.Contains(sql, "checkout.completed") || strings.Contains(sql, "production") {
		t.Fatalf("a value reached the SQL text: %s", sql)
	}
	for _, want := range []string{
		"toStartOfInterval(timestamp, INTERVAL {step:UInt32} SECOND)) AS t",
		"toString(body.country) AS g0",
		"sum(toFloat64OrNull(toString(body.amount))) AS a0",
		"uniq(toString(body.order_id)) AS a1",
		"event_type = {p",
		"toFloat64OrNull(toString(body.amount)) > {p",
		"positionCaseInsensitiveUTF8(toString(body.title), {p",
		"GROUP BY t, g0 ORDER BY t",
	} {
		if !strings.Contains(sql, want) {
			t.Errorf("missing %s in\n%s", want, sql)
		}
	}
	if params["step"] != "3600" || params["secs"] != "86400" {
		t.Errorf("params: %v", params)
	}
	vals := map[string]bool{}
	for _, v := range params {
		vals[v] = true
	}
	for _, v := range []string{"checkout.completed", "10", "'; DROP TABLE x --", "production"} {
		if !vals[v] {
			t.Errorf("value %q not bound: %v", v, params)
		}
	}
	if _, _, err := mustParse(t, "count() FROM events BY body.a-b").Events(time.Hour, nil); err == nil {
		t.Error("a path with '-' must be refused for events")
	}
}

func TestStepFor(t *testing.T) {
	q := &Query{}
	if q.StepFor(time.Hour) != time.Minute || q.StepFor(24*time.Hour) != 24*time.Minute {
		t.Fatal("auto step")
	}
	q.Step = time.Minute
	if q.StepFor(30*24*time.Hour) != 30*time.Minute {
		t.Fatalf("1440 bucket cap: %v", q.StepFor(30*24*time.Hour))
	}
}

// The level comes as people's SDKs wrote it (ERROR, Warning, info): a
// comparison ignores case and warn and warning are one level.
func TestLogsLevelIgnoresCase(t *testing.T) {
	cases := map[string]string{
		"count() FROM logs WHERE level = 'ERROR'":                  `level:~"(?i)^(error)$"`,
		"count() FROM logs WHERE level = 'warning'":                `level:~"(?i)^(warn|warning)$"`,
		"count() FROM logs WHERE level != 'debug'":                 `-level:~"(?i)^(debug)$"`,
		"count() FROM logs WHERE severity NOT IN ('info', 'warn')": `-level:~"(?i)^(info|warn|warning)$"`,
		"count() FROM logs BY level":                               `stats by (level)`,
	}
	for in, want := range cases {
		q, err := Parse(in)
		if err != nil {
			t.Fatalf("%s: %v", in, err)
		}
		got, err := q.Logs(time.Hour, nil)
		if err != nil {
			t.Fatalf("%s: %v", in, err)
		}
		if !strings.Contains(got, want) {
			t.Errorf("%s:\n got %s\nwant it to contain %s", in, got, want)
		}
	}
}
