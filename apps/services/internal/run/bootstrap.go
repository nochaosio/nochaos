package run

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/env"
)

// Trace starts tracing for service (see Tracing) and returns the function
// that flushes it, meant for a defer in main. When the exporter cannot be
// set up, it logs a warning and the returned function does nothing.
func Trace(ctx context.Context, log *slog.Logger, service string) func() {
	shutdown, err := Tracing(ctx, service)
	if err != nil {
		log.Warn("tracing disabled", "err", err)
		return func() {}
	}
	return func() { _ = shutdown(context.Background()) } // best effort at exit
}

// Mux returns a mux answering GET /healthz with 200 and, when metrics is
// not nil, serving it on GET /metrics.
func Mux(metrics http.Handler) *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
	if metrics != nil {
		mux.Handle("GET /metrics", metrics)
	}
	return mux
}

// RedisTimeouts are a service's Redis client timeouts. A zero value keeps
// the go-redis default, exactly as leaving the field out of redis.Options.
type RedisTimeouts struct {
	Dial, Read, Write time.Duration
}

// Redis returns a client for REDIS_ADDR (default localhost:6379) with
// REDIS_PASSWORD. The client connects lazily.
func Redis(t RedisTimeouts) *redis.Client {
	return redis.NewClient(redisOptions(t))
}

func redisOptions(t RedisTimeouts) *redis.Options {
	return &redis.Options{
		Addr:        env.String("REDIS_ADDR", "localhost:6379"),
		Password:    env.String("REDIS_PASSWORD", ""),
		DialTimeout: t.Dial, ReadTimeout: t.Read, WriteTimeout: t.Write,
	}
}

// Connect opens a PostgreSQL pool: db.Connect (pool plus ping), or
// pgxpool.New where a service must start without a reachable database.
type Connect func(ctx context.Context, dsn string) (*pgxpool.Pool, error)

// Postgres opens a pool on DATABASE_URL (defaultDSN when unset) with
// connect, and exits through Fatal with msg when that fails. The caller
// closes the pool.
func Postgres(ctx context.Context, log *slog.Logger, connect Connect, defaultDSN, msg string) *pgxpool.Pool {
	pool, err := connect(ctx, env.String("DATABASE_URL", defaultDSN))
	if err != nil {
		Fatal(log, msg, err)
	}
	return pool
}
