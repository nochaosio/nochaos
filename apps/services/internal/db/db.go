// Package db connects to PostgreSQL and applies the embedded migrations.
package db

import (
	"context"
	"embed"
	"fmt"
	"io/fs"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/nochaosio/nochaos/apps/services/internal/env"
)

//go:embed migrations/*.sql
var migrations embed.FS

// Pool defaults, each overridable by the DSN (pool_max_conns,
// statement_timeout) or by the environment (DB_MAX_CONNS,
// DB_STATEMENT_TIMEOUT; 0 turns the timeout off).
const (
	defaultMaxConns         = 10
	defaultStatementTimeout = 15 * time.Second
)

// Connect opens a pool sized defaultMaxConns (pgxpool alone sizes it by the
// node's CPUs, whatever the pod's limit) where no statement runs longer
// than defaultStatementTimeout, so one runaway query cannot hold a
// connection and its locks forever.
func Connect(ctx context.Context, dsn string) (*pgxpool.Pool, error) {
	return ConnectSized(defaultMaxConns)(ctx, dsn)
}

// ConnectSized is Connect with another default pool size (the API serves
// requests and runs the background jobs, so it gets more).
func ConnectSized(maxConns int) func(ctx context.Context, dsn string) (*pgxpool.Pool, error) {
	return func(ctx context.Context, dsn string) (*pgxpool.Pool, error) {
		cfg, err := poolConfig(dsn, maxConns, env.Int, env.Duration)
		if err != nil {
			return nil, err
		}
		return open(ctx, cfg)
	}
}

// poolConfig applies the defaults the DSN does not set itself.
func poolConfig(dsn string, maxConns int, getInt func(string, int) int, getDur func(string, time.Duration) time.Duration) (*pgxpool.Config, error) {
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, err
	}
	if !strings.Contains(dsn, "pool_max_conns") {
		if n := getInt("DB_MAX_CONNS", maxConns); n > 0 {
			cfg.MaxConns = int32(min(n, 1000)) //nolint:gosec // bounded above
		}
	}
	if _, set := cfg.ConnConfig.RuntimeParams["statement_timeout"]; !set {
		if d := getDur("DB_STATEMENT_TIMEOUT", defaultStatementTimeout); d > 0 {
			cfg.ConnConfig.RuntimeParams["statement_timeout"] = strconv.FormatInt(d.Milliseconds(), 10)
		}
	}
	return cfg, nil
}

func open(ctx context.Context, cfg *pgxpool.Config) (*pgxpool.Pool, error) {
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, err
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, err
	}
	return pool, nil
}

// Migrate applies pending migrations under an advisory lock, so several
// replicas can start together. An edition's own tables come from its own
// migrations (bootstrap.Extensions.Migrate), never from these.
func Migrate(ctx context.Context, pool *pgxpool.Pool) error {
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	// Waiting for another replica's migrations and building indexes may take
	// longer than the pool's statement_timeout: lift it on this session.
	if _, err := conn.Exec(ctx, `SET statement_timeout = 0`); err != nil {
		return err
	}
	defer conn.Exec(context.Background(), `RESET statement_timeout`) //nolint:errcheck
	if _, err := conn.Exec(ctx, `SELECT pg_advisory_lock(7212001)`); err != nil {
		return err
	}
	defer conn.Exec(context.Background(), `SELECT pg_advisory_unlock(7212001)`) //nolint:errcheck

	if _, err := conn.Exec(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`); err != nil {
		return err
	}
	names, err := fs.Glob(migrations, "migrations/*.sql")
	if err != nil {
		return err
	}
	sort.Strings(names)
	for _, name := range names {
		var done bool
		if err := conn.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE name=$1)`, name).Scan(&done); err != nil {
			return err
		}
		if done {
			continue
		}
		sql, _ := migrations.ReadFile(name)
		tx, err := conn.Begin(ctx)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, string(sql)); err != nil {
			tx.Rollback(ctx) //nolint:errcheck
			return fmt.Errorf("migration %s: %w", name, err)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO schema_migrations(name) VALUES ($1)`, name); err != nil {
			tx.Rollback(ctx) //nolint:errcheck
			return err
		}
		if err := tx.Commit(ctx); err != nil {
			return err
		}
	}
	return nil
}

// WaitMigrated blocks until the named migration is applied (by the API,
// the only service that runs them), so a service that starts first does
// not fail on a missing table.
func WaitMigrated(ctx context.Context, pool *pgxpool.Pool, name string, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	for {
		var done bool
		err := pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE name=$1)`, "migrations/"+name).Scan(&done)
		if err == nil && done {
			return nil
		}
		if time.Now().After(deadline) {
			if err != nil {
				return fmt.Errorf("migration %s: %w", name, err)
			}
			return fmt.Errorf("migration %s not applied (is the api running?)", name)
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
}
