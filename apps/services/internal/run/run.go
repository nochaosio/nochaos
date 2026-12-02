// Package run holds process bootstrap shared by every binary: logging,
// signal handling and an HTTP server with graceful shutdown.
package run

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/env"
)

func Logger(service string) *slog.Logger {
	level := slog.LevelInfo
	if env.Bool("DEBUG", false) {
		level = slog.LevelDebug
	}
	return slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: level})).With("service", service)
}

// Context is cancelled on SIGINT or SIGTERM.
func Context() (context.Context, context.CancelFunc) {
	return signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
}

// Serve runs an HTTP server until ctx is done, then drains for up to 10 s.
func Serve(ctx context.Context, log *slog.Logger, addr string, h http.Handler) error {
	// No ReadTimeout or WriteTimeout: the read deadline cancels the request
	// context of long handlers, and some handlers stream (SSE).
	srv := &http.Server{
		Addr: addr, Handler: Handler(h),
		ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute, MaxHeaderBytes: 128 << 10,
	}
	profiling(ctx, log) // PPROF_ADDR, off by default (profiling.go)
	errc := make(chan error, 1)
	go func() { errc <- srv.ListenAndServe() }()
	log.Info("listening", "addr", addr)
	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	sctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(sctx); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// Fatal logs and exits; used for startup errors.
func Fatal(log *slog.Logger, msg string, err error) {
	log.Error(msg, "err", err)
	os.Exit(1)
}
