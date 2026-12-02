//go:build integration

package api

import (
	"context"
	"testing"
	"time"
)

func seedLogPattern(t *testing.T, ctx context.Context, srv *Server, tenant, id, service, template, severity string, newUntil *time.Time, minutes map[time.Time]int64) {
	t.Helper()
	now := time.Now()
	if _, err := srv.store.DB.Exec(ctx, `
		INSERT INTO log_patterns (tenant_id, id, environment, service, template, severity, first_seen, last_seen, total, bytes, example, max_lines, is_new_until)
		VALUES ($1,$2,'production',$3,$4,$5,$6,$7,1000,100000,'example <num>',1,$8)`,
		tenant, id, service, template, severity, now.Add(-2*time.Hour), now, newUntil); err != nil {
		t.Fatal(err)
	}
	for m, n := range minutes {
		if _, err := srv.store.DB.Exec(ctx, `INSERT INTO log_pattern_minutes (tenant_id, id, minute, count, bytes) VALUES ($1,$2,$3,$4,$5)`,
			tenant, id, m, n, n*100); err != nil {
			t.Fatal(err)
		}
	}
}

func TestLogPatternsListDetailAndIsolation(t *testing.T) {
	srv, ts, _, _ := setupIntegration(t)
	ctx := context.Background()
	alice, aliceTenant := signupClient(t, ts.URL)
	bob, bobTenant := signupClient(t, ts.URL)

	now := time.Now().Truncate(time.Minute)
	soon := now.Add(6 * time.Hour)
	seedLogPattern(t, ctx, srv, aliceTenant, "00000000000000a1", "checkout", "GET /cart returned in <num> ms", "info", nil,
		map[time.Time]int64{now.Add(-10 * time.Minute): 300, now.Add(-5 * time.Minute): 300})
	seedLogPattern(t, ctx, srv, aliceTenant, "00000000000000a2", "checkout", "payment provider timeout after <num> ms", "error", &soon,
		map[time.Time]int64{now.Add(-5 * time.Minute): 100})
	seedLogPattern(t, ctx, srv, aliceTenant, "00000000000000a3", "cart", "cache lookup for key <*>", "debug", nil,
		map[time.Time]int64{now.Add(-3 * time.Hour): 50}) // outside a 1h range
	seedLogPattern(t, ctx, srv, bobTenant, "00000000000000b1", "checkout", "bob secret pattern", "info", nil,
		map[time.Time]int64{now.Add(-5 * time.Minute): 999})
	if _, err := srv.store.DB.Exec(ctx, `INSERT INTO log_pattern_events (tenant_id, id, kind, at, detail) VALUES
		($1,'00000000000000a2','new',$2,'{"template":"payment provider timeout after <num> ms"}'),
		($1,'00000000000000a2','surge',$3,'{"count":100,"share":0.14,"baseline_share":0.01}')`,
		aliceTenant, now.Add(-20*time.Minute), now.Add(-5*time.Minute)); err != nil {
		t.Fatal(err)
	}

	type listResp struct {
		Summary  LogPatternSummary `json:"summary"`
		Patterns []LogPattern      `json:"patterns"`
	}
	var list listResp
	if code := alice.do("GET", "/api/logs/patterns?range=1h", nil, &list); code != 200 {
		t.Fatalf("list: %d", code)
	}
	if list.Summary.Patterns != 2 || list.Summary.Logs != 700 || list.Summary.New != 1 || list.Summary.Surging != 1 || list.Summary.Services != 1 {
		t.Fatalf("summary: %+v", list.Summary)
	}
	if len(list.Patterns) != 2 || list.Patterns[0].ID != "00000000000000a1" || list.Patterns[0].Count != 600 || list.Patterns[0].Bytes != 60000 {
		t.Fatalf("patterns: %+v", list.Patterns)
	}
	if p := list.Patterns[0]; p.Share < 0.85 || p.Share > 0.86 || len(p.Spark) == 0 || p.IsNew || p.Surging {
		t.Fatalf("first pattern: %+v", p)
	}
	if p := list.Patterns[1]; !p.IsNew || !p.Surging || p.NewUntil == nil {
		t.Fatalf("second pattern flags: %+v", p)
	}

	// Sorts and filters.
	if alice.do("GET", "/api/logs/patterns?range=1h&sort=surge", nil, &list); list.Patterns[0].ID != "00000000000000a2" {
		t.Fatalf("sort=surge: %+v", list.Patterns)
	}
	if alice.do("GET", "/api/logs/patterns?range=1h&sort=new", nil, &list); list.Patterns[0].ID != "00000000000000a2" {
		t.Fatalf("sort=new: %+v", list.Patterns)
	}
	if alice.do("GET", "/api/logs/patterns?range=1h&severity=error", nil, &list); len(list.Patterns) != 1 || list.Patterns[0].Severity != "error" {
		t.Fatalf("severity filter: %+v", list.Patterns)
	}
	if alice.do("GET", "/api/logs/patterns?range=1h&q=TIMEOUT", nil, &list); len(list.Patterns) != 1 {
		t.Fatalf("search: %+v", list.Patterns)
	}
	if alice.do("GET", "/api/logs/patterns?range=1h&q=%25", nil, &list); len(list.Patterns) != 0 {
		t.Fatalf("a percent sign is literal text, not a wildcard: %+v", list.Patterns)
	}
	if alice.do("GET", "/api/logs/patterns?range=6h&service=cart", nil, &list); len(list.Patterns) != 1 || list.Patterns[0].Service != "cart" {
		t.Fatalf("service filter: %+v", list.Patterns)
	}
	if alice.do("GET", "/api/logs/patterns?range=1h&limit=1", nil, &list); len(list.Patterns) != 1 || list.Summary.Patterns != 2 {
		t.Fatalf("limit: %+v", list)
	}
	for _, bad := range []string{"sort=x", "severity=fatal", "limit=-1", "range=2y"} {
		if code := alice.do("GET", "/api/logs/patterns?"+bad, nil, nil); code != 400 {
			t.Fatalf("%s: %d", bad, code)
		}
	}

	// Detail.
	var d LogPatternDetail
	if code := alice.do("GET", "/api/logs/patterns/00000000000000a2?range=1h", nil, &d); code != 200 {
		t.Fatalf("detail: %d", code)
	}
	if d.Count != 100 || d.ServiceCount != 700 || len(d.Series) != 1 || len(d.Events) != 2 || d.Events[0].Kind != "surge" || !d.Surging || !d.IsNew {
		t.Fatalf("detail: %+v", d)
	}

	// Isolation: bob never sees alice's patterns, and alice's id is a 404 for him.
	if bob.do("GET", "/api/logs/patterns?range=1h", nil, &list); len(list.Patterns) != 1 || list.Patterns[0].ID != "00000000000000b1" || list.Summary.Logs != 999 {
		t.Fatalf("bob list: %+v", list)
	}
	if code := bob.do("GET", "/api/logs/patterns/00000000000000a2?range=1h", nil, nil); code != 404 {
		t.Fatalf("cross-tenant detail: %d", code)
	}
	if code := alice.do("GET", "/api/logs/patterns/00000000000000ff", nil, nil); code != 404 {
		t.Fatalf("unknown id: %d", code)
	}
}

func TestLogPatternRetention(t *testing.T) {
	srv, _, _, _ := setupIntegration(t)
	ctx := context.Background()
	tenant := uniq()
	old := time.Now().Add(-40 * 24 * time.Hour)
	seedLogPattern(t, ctx, srv, tenant, "00000000000000c1", "svc", "old <*>", "info", nil, map[time.Time]int64{old: 1, time.Now(): 1})
	if _, err := srv.store.DB.Exec(ctx, `UPDATE log_patterns SET last_seen = $2 WHERE tenant_id = $1`, tenant, old); err != nil {
		t.Fatal(err)
	}
	if err := srv.pruneStreamTables(ctx); err != nil {
		t.Fatal(err)
	}
	var patterns, minutes int
	_ = srv.store.DB.QueryRow(ctx, `SELECT count(*) FROM log_patterns WHERE tenant_id = $1`, tenant).Scan(&patterns)
	_ = srv.store.DB.QueryRow(ctx, `SELECT count(*) FROM log_pattern_minutes WHERE tenant_id = $1`, tenant).Scan(&minutes)
	if patterns != 0 || minutes != 1 {
		t.Fatalf("after retention: %d patterns, %d minutes", patterns, minutes)
	}
}

// A job restart without state restarts its running totals from zero; the
// per-minute rows keep the truth, so totals must never fall below them.
func TestLogPatternTotalsNeverBelowStoredMinutes(t *testing.T) {
	srv, ts, _, _ := setupIntegration(t)
	ctx := context.Background()
	alice, tenant := signupClient(t, ts.URL)
	now := time.Now().Truncate(time.Minute)
	seedLogPattern(t, ctx, srv, tenant, "00000000000000c1", "checkout", "restarted job <num>", "info", nil,
		map[time.Time]int64{now.Add(-10 * time.Minute): 1500, now.Add(-2 * time.Minute): 500})
	// The seed writes total 1000 / bytes 100000 (the job's view after its restart).
	var list struct {
		Patterns []LogPattern `json:"patterns"`
	}
	if code := alice.do("GET", "/api/logs/patterns?range=1h", nil, &list); code != 200 || len(list.Patterns) != 1 {
		t.Fatalf("list: %d %+v", code, list.Patterns)
	}
	if p := list.Patterns[0]; p.Total != 2000 || p.TotalBytes != 200000 || p.Count != 2000 {
		t.Fatalf("totals must cover the stored minutes: %+v", p)
	}
	var d LogPatternDetail
	if code := alice.do("GET", "/api/logs/patterns/00000000000000c1?range=1h", nil, &d); code != 200 || d.Total != 2000 || d.TotalBytes != 200000 {
		t.Fatalf("detail: %d total %d bytes %d", code, d.Total, d.TotalBytes)
	}
}
