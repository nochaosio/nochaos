package oql

import (
	"strings"
	"testing"
	"time"
)

func TestAdvancedOnlyWhenUsed(t *testing.T) {
	if mustParse(t, "count() FROM logs BY service TIMESERIES").Advanced() {
		t.Fatal("a plain query is not advanced")
	}
	for _, s := range []string{
		"percentage(count(), WHERE level = 'error') FROM logs",
		"filter(sum(amount), WHERE country = 'BR') FROM events",
		"count() FROM events TIMESERIES COMPARE WITH 1 day AGO",
		"funnel(user, WHERE type = 'a', WHERE type = 'b') FROM events",
	} {
		if !mustParse(t, s).Advanced() {
			t.Errorf("%s: should be advanced", s)
		}
	}
}

func TestPercentageAndFilterEvents(t *testing.T) {
	q := mustParse(t, "percentage(count(), WHERE type = 'payment.failed') AS failure, filter(sum(amount), WHERE country IN ('BR','US')) FROM events BY source LIMIT 5")
	if q.Aggs[0].Label() != "failure" || q.Aggs[1].Label() != "filter(sum(amount))" {
		t.Fatalf("labels: %q %q", q.Aggs[0].Label(), q.Aggs[1].Label())
	}
	sql, params, err := q.Events(time.Hour, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"100 * countIf(event_type = {p0:String}) / count() AS a0", "sumIf(toFloat64OrNull(toString(body.amount)), toString(body.country) IN ({p1:String}, {p2:String})) AS a1"} {
		if !strings.Contains(sql, want) {
			t.Errorf("missing %q in %s", want, sql)
		}
	}
	if params["p0"] != "payment.failed" || params["p2"] != "US" || strings.Contains(sql, "payment.failed") {
		t.Fatalf("values must be bound: %v %s", params, sql)
	}
}

func TestPercentageLogs(t *testing.T) {
	q := mustParse(t, "percentage(count(), WHERE level = 'error') AS errors FROM logs BY service")
	lq, err := q.Logs(time.Hour, nil)
	if err != nil {
		t.Fatal(err)
	}
	want := `* | stats by (service.name) count() if (level:~"(?i)^(error)$") as a0_n, count() as a0_d | math (a0_n * 100 / a0_d) as a0 | rename service.name as g0 | sort by (a0 desc) | limit 100`
	if lq != want {
		t.Fatalf("got  %s\nwant %s", lq, want)
	}
	q = mustParse(t, "filter(p95(duration), WHERE service = 'api') FROM logs TIMESERIES 5m")
	if lq, _ = q.Logs(time.Hour, nil); !strings.Contains(lq, `quantile(0.95, duration) if (service.name:="api") as a0`) {
		t.Fatalf("filter on logs: %s", lq)
	}
}

func TestFunnel(t *testing.T) {
	q := mustParse(t, "funnel(session, WHERE type = 'page.view' AS 'Visited', WHERE type = 'cart.add' AS Cart, WHERE type = 'checkout.completed') FROM events WHERE country = 'BR'")
	if q.Funnel == nil || q.Funnel.Field != "session" || len(q.Funnel.Steps) != 3 || q.Funnel.Steps[0].Name != "Visited" || q.Funnel.Steps[2].Name != "Step 3" {
		t.Fatalf("funnel: %+v", q.Funnel)
	}
	sql, params, err := q.Events(24*time.Hour, []string{"prod"})
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"windowFunnel({win:UInt32})(toDateTime(timestamp), (event_type = {p0:String}), (event_type = {p1:String}), (event_type = {p2:String}))",
		"GROUP BY u) GROUP BY level", "toString(body.session) != ''", "environment = {p3:String}"} {
		if !strings.Contains(sql, want) {
			t.Errorf("missing %q in %s", want, sql)
		}
	}
	if params["win"] != "86400" || params["p1"] != "cart.add" || params["p4"] != "BR" {
		t.Fatalf("params: %v", params)
	}
}

func TestCompareWith(t *testing.T) {
	for s, want := range map[string]time.Duration{
		"count() FROM events TIMESERIES COMPARE WITH 1 day AGO":        24 * time.Hour,
		"count() FROM events TIMESERIES compare with 2 hours ago":      2 * time.Hour,
		"count() FROM logs BY service COMPARE WITH 1w AGO LIMIT 5":     7 * 24 * time.Hour,
		"count() FROM logs TIMESERIES 5m COMPARE WITH 30 minutes AGO;": 30 * time.Minute,
	} {
		if q := mustParse(t, s); q.Compare != want {
			t.Errorf("%s: compare %v, want %v", s, q.Compare, want)
		}
	}
	q := mustParse(t, "count() FROM events TIMESERIES COMPARE WITH 1 day AGO")
	sql, params, _ := q.EventsAt(time.Hour, nil, q.Compare)
	if !strings.Contains(sql, "timestamp < now64(3) - INTERVAL {off:UInt32} SECOND") || params["off"] != "86400" || params["secs"] != "90000" {
		t.Fatalf("shifted range: %s %v", sql, params)
	}
}

func TestAdvancedErrors(t *testing.T) {
	for s, want := range map[string]string{
		"percentage(sum(amount), WHERE x = 1) FROM events":                      "percentage() takes count()",
		"percentage(count()) FROM events":                                       "needs a condition",
		"filter(percentage(count(), WHERE a = 1), WHERE b = 1) FROM events":     "cannot wrap",
		"funnel(user, WHERE type = 'a') FROM events":                            "at least two steps",
		"funnel(user, WHERE type = 'a', WHERE type = 'b') FROM logs":            "reads events",
		"funnel(user, WHERE type = 'a', WHERE type = 'b'), count() FROM events": "only aggregation",
		"funnel(user, WHERE a = 1, WHERE b = 2) FROM events BY country":         "takes no BY",
		"count() FROM events COMPARE WITH 1 year AGO":                           "minutes, hours, days or weeks",
		"count() FROM events COMPARE WITH 60 days AGO":                          "30 days",
		"count() FROM events COMPARE 1 day AGO":                                 "COMPARE WITH",
		"count() FROM events COMPARE WITH 1 day":                                "AGO",
	} {
		_, err := Parse(s)
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: got %v, want %q", s, err, want)
		}
	}
}

func TestStarMatchesEverything(t *testing.T) {
	q := mustParse(t, "count() FROM logs WHERE service = '*' AND level = 'error'")
	if lq, _ := q.Logs(time.Hour, nil); lq != `(*) AND (level:~"(?i)^(error)$") | stats count() as a0` {
		t.Fatalf("logs: %s", lq)
	}
	q = mustParse(t, "count() FROM events WHERE country = '*'")
	if sql, _, _ := q.Events(time.Hour, nil); !strings.Contains(sql, "(1 = 1)") {
		t.Fatalf("events: %s", sql)
	}
}
