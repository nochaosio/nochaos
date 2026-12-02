package oql

import (
	"strings"
	"testing"
	"time"
)

// Several environments (env=production,staging) render as one LogsQL in()
// filter and one ClickHouse IN with a bound parameter per name.
func TestEnvironmentListCompiles(t *testing.T) {
	two := []string{"production", "staging"}
	logs := mustParse(t, "count() FROM logs WHERE level = 'error'")
	got, err := logs.Logs(time.Hour, two)
	if err != nil || !strings.Contains(got, `AND deployment.environment.name:in("production","staging")`) {
		t.Fatalf("logs: %s %v", got, err)
	}
	spans := mustParse(t, "count() FROM spans")
	got, err = spans.Logs(time.Hour, two)
	if err != nil || !strings.Contains(got, `"resource_attr:deployment.environment.name":in("production","staging")`) {
		t.Fatalf("spans: %s %v", got, err)
	}
	if got, _ = spans.Logs(time.Hour, two[:1]); !strings.Contains(got, `"resource_attr:deployment.environment.name":="production"`) {
		t.Fatalf("spans one env: %s", got)
	}

	for _, src := range []string{
		"count() FROM events BY type",
		"SELECT type, title FROM events LIMIT 5",
		"funnel(user_id, WHERE type = 'a', WHERE type = 'b') FROM events",
	} {
		q := mustParse(t, src)
		sql, params, err := q.Events(time.Hour, two)
		if err != nil {
			t.Fatalf("%s: %v", src, err)
		}
		if strings.Contains(sql, "production") || strings.Contains(sql, "staging") {
			t.Fatalf("%s: a name reached the SQL text: %s", src, sql)
		}
		if !strings.Contains(sql, "environment IN ({p") {
			t.Fatalf("%s: no IN filter: %s", src, sql)
		}
		vals := map[string]bool{}
		for _, v := range params {
			vals[v] = true
		}
		if !vals["production"] || !vals["staging"] {
			t.Fatalf("%s: params %v", src, params)
		}
		// One environment keeps today's equality.
		sql, _, _ = q.Events(time.Hour, two[1:])
		if !strings.Contains(sql, "environment = {p") || strings.Contains(sql, "environment IN") {
			t.Fatalf("%s one env: %s", src, sql)
		}
	}
}
