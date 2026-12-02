package bootstrap

import (
	"context"
	"log/slog"
	"net/http"

	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/run"
)

// Process helpers for binaries built outside this module (another edition's
// cmd/*), so every service logs, traces, serves and stops the same way.

// Logger is the JSON logger of a service (DEBUG=true for debug lines),
// tagged with its name.
func Logger(service string) *slog.Logger { return run.Logger(service) }

// Context is cancelled on SIGINT or SIGTERM.
func Context() (context.Context, context.CancelFunc) { return run.Context() }

// Trace starts OpenTelemetry tracing when OTEL_EXPORTER_OTLP_ENDPOINT is set
// and returns the function that flushes it; otherwise it does nothing.
func Trace(ctx context.Context, log *slog.Logger, service string) func() {
	return run.Trace(ctx, log, service)
}

// Fatal logs err and exits with status 1.
func Fatal(log *slog.Logger, msg string, err error) { run.Fatal(log, msg, err) }

// Redis connects to REDIS_ADDR (REDIS_PASSWORD), with the client's default
// timeouts.
func Redis() *redis.Client { return run.Redis(run.RedisTimeouts{}) }

// Mux is a ServeMux with /healthz and, when metrics is not nil, /metrics.
func Mux(metrics http.Handler) *http.ServeMux { return run.Mux(metrics) }

// Serve serves h on addr until ctx is cancelled, then drains requests.
func Serve(ctx context.Context, log *slog.Logger, addr string, h http.Handler) error {
	return run.Serve(ctx, log, addr, h)
}
