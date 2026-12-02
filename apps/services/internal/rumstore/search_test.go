package rumstore

import (
	"strings"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/rum"
)

func TestConditionsRenumberPlaceholders(t *testing.T) {
	c := &conditions{}
	c.add(`tenant_id = $1`, "t")
	c.add(`(a, b) < ($1, $2)`, 1, 2)
	c.add(`x = $1`, "x")
	want := " WHERE tenant_id = $1 AND (a, b) < ($2, $3) AND x = $4"
	if c.where() != want || len(c.args) != 4 {
		t.Fatalf("%q %v", c.where(), c.args)
	}
	// $1 inside a longer placeholder ($10) must not be rewritten twice.
	c2 := &conditions{}
	for i := 0; i < 10; i++ {
		c2.add(`a = $1`, i)
	}
	c2.add(`(a, b) < ($1, $2)`, 1, 2)
	if !strings.HasSuffix(c2.where(), "($11, $12)") {
		t.Fatalf("%q", c2.where())
	}
}

func TestQueryBuildSkipsOwnDimensionForFacets(t *testing.T) {
	yes := true
	q := Query{TenantID: "t", From: time.Unix(0, 0), To: time.Unix(10, 0), Browsers: []string{"Chrome"}, OSes: []string{"Linux"},
		HasErrors: &yes, Text: "Ana", Attributes: map[string]string{"plan": "pro"}, URLPrefix: "https://a/"}
	all := q.build("").where()
	for _, want := range []string{"browser = ANY", "os = ANY", "error_count > 0", "search_text LIKE", "attributes @>", "entry_url LIKE"} {
		if !strings.Contains(all, want) {
			t.Errorf("missing %q in %s", want, all)
		}
	}
	if b := q.build("browser").where(); strings.Contains(b, "browser = ANY") || !strings.Contains(b, "os = ANY") {
		t.Fatalf("the browser facet must not filter on browser: %s", b)
	}
	// The free text is lowered to match search_text.
	c := q.build("")
	found := false
	for _, a := range c.args {
		if s, ok := a.(string); ok && s == "ana" {
			found = true
		}
	}
	if !found {
		t.Fatal("text filter must be lowercased")
	}
}

func TestCursorRoundTripAndValidation(t *testing.T) {
	enc := encodeCursor(cursor{Sort: "2026-07-21T18:04:11.221Z", ID: "abc"})
	c, err := decodeCursor(enc)
	if err != nil || c.ID != "abc" {
		t.Fatal(err, c)
	}
	for _, bad := range []string{"%%%", "e30", "eyJzIjoiMSJ9"} { // garbage, {}, {"s":"1"} without id
		if _, err := decodeCursor(bad); err == nil {
			t.Errorf("%q accepted", bad)
		}
	}
	s := rum.Summary{SessionID: "x", StartedAt: time.Date(2026, 7, 21, 18, 4, 11, 221000000, time.UTC), DurationMs: 42, ErrorCount: 3, EventCount: 7}
	if sortValue(SortStartedAt, s) != "2026-07-21T18:04:11.221Z" || sortValue(SortDuration, s) != "42" || sortValue(SortErrors, s) != "3" || sortValue(SortEvents, s) != "7" {
		t.Fatal("sort values")
	}
}

func TestNormalizeDefaults(t *testing.T) {
	q := Query{Sort: "bogus", Order: "sideways", Limit: 500}
	q.normalize()
	if q.Sort != SortStartedAt || q.Order != "desc" || q.Limit != 25 || q.From.IsZero() || q.To.Sub(q.From) != 24*time.Hour {
		t.Fatalf("%+v", q)
	}
}

func TestWindowScope(t *testing.T) {
	w := Window{TenantID: "t", From: time.Unix(0, 0), To: time.Unix(1, 0), Environment: "prod", Attributes: map[string]string{"a": "b"}}
	sql, args := w.scope("s")
	if !strings.Contains(sql, "s.environment = $4") || !strings.Contains(sql, "s.attributes @> $5::jsonb") || len(args) != 5 {
		t.Fatalf("%s %d", sql, len(args))
	}
	psql, pargs := w.pageScope()
	if !strings.Contains(psql, "pv.environment = $4") || !strings.Contains(psql, "EXISTS") || len(pargs) != 5 {
		t.Fatalf("%s %d", psql, len(pargs))
	}
	plain, pl := Window{TenantID: "t", From: time.Unix(0, 0), To: time.Unix(1, 0)}.scope("")
	if plain != "tenant_id = $1 AND started_at >= $2 AND started_at <= $3 AND device_type <> 'bot'" || len(pl) != 3 {
		t.Fatal(plain)
	}
	// Bots stay out of the statistics unless asked for (docs/rum.md).
	if !strings.Contains(psql, "b.device_type = 'bot'") {
		t.Fatal(psql)
	}
	all, _ := Window{TenantID: "t", IncludeBots: true}.scope("")
	if strings.Contains(all, "bot") {
		t.Fatal(all)
	}
	allPages, _ := Window{TenantID: "t", IncludeBots: true}.pageScope()
	if strings.Contains(allPages, "bot") {
		t.Fatal(allPages)
	}
}

// A list of environments is one = ANY($n) with a text[] argument; one
// environment keeps the plain equality.
func TestWindowScopeEnvironmentList(t *testing.T) {
	w := Window{TenantID: "t", From: time.Unix(0, 0), To: time.Unix(1, 0), Environments: []string{"production", "staging"}}
	sql, args := w.scope("s")
	if !strings.Contains(sql, "s.environment = ANY($4)") || len(args) != 4 {
		t.Fatalf("%s %d", sql, len(args))
	}
	if l, ok := args[3].([]string); !ok || len(l) != 2 {
		t.Fatalf("arg %#v", args[3])
	}
	psql, _ := w.pageScope()
	if !strings.Contains(psql, "pv.environment = ANY($4)") {
		t.Fatal(psql)
	}
	one, oargs := Window{TenantID: "t", Environments: []string{"production"}}.scope("")
	if !strings.Contains(one, "environment = $4") || oargs[3] != "production" {
		t.Fatalf("%s %v", one, oargs)
	}
	q := Query{TenantID: "t", Environments: []string{"production", "staging"}}
	q.normalize()
	c := q.build("")
	if !strings.Contains(c.where(), "environment = ANY($4)") {
		t.Fatal(c.where())
	}
}

func TestStep(t *testing.T) {
	now := time.Now()
	cases := map[time.Duration]time.Duration{30 * time.Minute: time.Minute, 3 * time.Hour: 5 * time.Minute, 24 * time.Hour: 15 * time.Minute, 7 * 24 * time.Hour: time.Hour, 20 * 24 * time.Hour: 6 * time.Hour, 60 * 24 * time.Hour: 24 * time.Hour}
	for span, want := range cases {
		if got := Step(now.Add(-span), now); got != want {
			t.Errorf("%s: %s, want %s", span, got, want)
		}
	}
}

func TestShareTokenHashIsStable(t *testing.T) {
	plain, hash := newToken()
	if len(plain) < 40 || HashToken(plain) != hash {
		t.Fatal("token hash")
	}
	if p2, _ := newToken(); p2 == plain {
		t.Fatal("tokens must be random")
	}
}
