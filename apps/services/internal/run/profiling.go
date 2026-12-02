package run

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/pprof"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/env"
)

// profiling serves Go's runtime profiles (CPU, heap, goroutines, blocking)
// on their own listener when PPROF_ADDR is set, for example ":6060". Off by
// default, and never on the service's own port: a profile shows memory
// contents and stops the world while it is taken, so only an operator inside
// the cluster network should reach it (kubectl port-forward, or a debug
// container in Compose).
//
//	go tool pprof http://<pod>:6060/debug/pprof/profile?seconds=30
//	go tool pprof http://<pod>:6060/debug/pprof/heap
func profiling(ctx context.Context, log *slog.Logger) {
	addr := env.String("PPROF_ADDR", "")
	if addr == "" {
		return
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/debug/pprof/", pprof.Index)
	mux.HandleFunc("/debug/pprof/cmdline", pprof.Cmdline)
	mux.HandleFunc("/debug/pprof/profile", pprof.Profile)
	mux.HandleFunc("/debug/pprof/symbol", pprof.Symbol)
	mux.HandleFunc("/debug/pprof/trace", pprof.Trace)
	srv := &http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	go func() {
		log.Info("profiling", "addr", addr)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Warn("profiling listener stopped", "err", err)
		}
	}()
	go func() {
		<-ctx.Done()
		// ctx is already done here: shut down on a context that keeps its values
		// but not its cancellation, with a deadline of its own.
		sctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
		defer cancel()
		_ = srv.Shutdown(sctx)
	}()
}
