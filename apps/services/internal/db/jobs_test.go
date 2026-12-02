package db

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

// fakeExec records statements and answers each with the next row count.
type fakeExec struct {
	sqls  []string
	args  [][]any
	rows  []int64
	fails bool
}

func (f *fakeExec) Exec(_ context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	f.sqls = append(f.sqls, sql)
	f.args = append(f.args, args)
	if f.fails {
		return pgconn.CommandTag{}, errors.New("db down")
	}
	n := int64(0)
	if len(f.rows) > 0 {
		n, f.rows = f.rows[0], f.rows[1:]
	}
	return pgconn.NewCommandTag("DELETE " + strconv.FormatInt(n, 10)), nil
}

func TestClaimWinsOnlyWhenARowChanged(t *testing.T) {
	f := &fakeExec{rows: []int64{1, 0}}
	ok, err := Claim(context.Background(), f, "api:purge", time.Minute)
	if err != nil || !ok {
		t.Fatalf("first claim: %v %v", ok, err)
	}
	if ok, _ := Claim(context.Background(), f, "api:purge", time.Minute); ok {
		t.Fatal("a claim that changed no row must lose")
	}
	if f.args[0][0] != "api:purge" || f.args[0][1] != 60.0 {
		t.Fatalf("args: %v", f.args[0])
	}
	if !strings.Contains(f.sqls[0], "ON CONFLICT (name) DO UPDATE") || !strings.Contains(f.sqls[0], "WHERE job_runs.started_at <=") {
		t.Fatalf("claim must be a single conditional upsert: %s", f.sqls[0])
	}
	if _, err := Claim(context.Background(), &fakeExec{fails: true}, "x", time.Second); err == nil {
		t.Fatal("error swallowed")
	}
}

func TestClaimSlack(t *testing.T) {
	if got := ClaimSlack(time.Minute); got != 54*time.Second {
		t.Fatalf("slack: %v", got)
	}
}

func TestDeleteBeforeBatches(t *testing.T) {
	// Full batches go on, a short one stops.
	f := &fakeExec{rows: []int64{100, 100, 30, 100}}
	n, err := DeleteBefore(context.Background(), f, "alert_history", "at", "", time.Now(), 100, 10)
	if err != nil || n != 230 || len(f.sqls) != 3 {
		t.Fatalf("n=%d err=%v statements=%d", n, err, len(f.sqls))
	}
	want := `DELETE FROM alert_history WHERE ctid = ANY (ARRAY(SELECT ctid FROM alert_history WHERE at < $1 LIMIT 100))`
	if f.sqls[0] != want {
		t.Fatalf("sql: %s", f.sqls[0])
	}
	// maxBatches bounds one call.
	f = &fakeExec{rows: []int64{5, 5, 5, 5}}
	if n, _ := DeleteBefore(context.Background(), f, "t", "c", "done", time.Now(), 5, 2); n != 10 || len(f.sqls) != 2 {
		t.Fatalf("n=%d statements=%d", n, len(f.sqls))
	}
	if !strings.Contains(f.sqls[0], "WHERE c < $1 AND (done) LIMIT 5") {
		t.Fatalf("where: %s", f.sqls[0])
	}
	if _, err := DeleteBefore(context.Background(), &fakeExec{fails: true}, "t", "c", "", time.Now(), 5, 2); err == nil || !strings.Contains(err.Error(), "prune t") {
		t.Fatalf("err: %v", err)
	}
}

func TestPoolConfigDefaults(t *testing.T) {
	noEnvInt := func(_ string, def int) int { return def }
	noEnvDur := func(_ string, def time.Duration) time.Duration { return def }
	cfg, err := poolConfig("postgres://u:p@localhost:5432/db", 20, noEnvInt, noEnvDur)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.MaxConns != 20 || cfg.ConnConfig.RuntimeParams["statement_timeout"] != "15000" {
		t.Fatalf("defaults: %d %q", cfg.MaxConns, cfg.ConnConfig.RuntimeParams["statement_timeout"])
	}
	// The DSN wins over the defaults.
	cfg, _ = poolConfig("postgres://u:p@localhost:5432/db?pool_max_conns=3&statement_timeout=500", 20, noEnvInt, noEnvDur)
	if cfg.MaxConns != 3 || cfg.ConnConfig.RuntimeParams["statement_timeout"] != "500" {
		t.Fatalf("dsn: %d %q", cfg.MaxConns, cfg.ConnConfig.RuntimeParams["statement_timeout"])
	}
	// The environment overrides the defaults; a zero timeout turns it off.
	envInt := func(k string, def int) int {
		if k == "DB_MAX_CONNS" {
			return 7
		}
		return def
	}
	envDur := func(k string, def time.Duration) time.Duration {
		if k == "DB_STATEMENT_TIMEOUT" {
			return 0
		}
		return def
	}
	cfg, _ = poolConfig("postgres://u:p@localhost:5432/db", 20, envInt, envDur)
	if _, set := cfg.ConnConfig.RuntimeParams["statement_timeout"]; cfg.MaxConns != 7 || set {
		t.Fatalf("env: %d %v", cfg.MaxConns, cfg.ConnConfig.RuntimeParams)
	}
}
