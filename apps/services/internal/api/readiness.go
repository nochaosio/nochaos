package api

import (
	"context"
	"errors"
	"net"
	"net/http"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

// After a power-off every pod starts at once and the API used to be Ready
// before Redis: for about a minute sign-in answered 500 "internal error"
// (dial tcp ...:6379: connection refused, 2026-11-17). Two guards:
//
//   - GET /readyz (the Deployment's readiness probe) stays 503 until Redis
//     and Postgres have answered once since the process started, so the
//     gateway sends no traffic to an API that cannot sign anyone in. It is
//     checked only until the first success: a later Redis outage must not
//     take every API replica out of the Service at once.
//   - a request that fails because a dependency is unreachable answers 503
//     "starting" with Retry-After instead of a bare 500 (dependencyDown).

// depsReady flips to true once every dependency answered.
type depsReady struct{ ok atomic.Bool }

// waitDeps pings the dependencies every interval until all answer.
func (s *Server) waitDeps(ctx context.Context, interval time.Duration) {
	for {
		if s.depsOnce(ctx) {
			s.ready.ok.Store(true)
			s.log.Info("dependencies reachable: ready")
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(interval):
		}
	}
}

func (s *Server) depsOnce(ctx context.Context) bool {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if s.rdb != nil {
		if err := s.rdb.Ping(ctx).Err(); err != nil {
			s.log.Warn("waiting for redis", "err", err)
			return false
		}
	}
	if s.store != nil && s.store.DB != nil {
		if err := s.store.DB.Ping(ctx); err != nil {
			s.log.Warn("waiting for postgres", "err", err)
			return false
		}
	}
	return true
}

func (s *Server) readyz(w http.ResponseWriter, _ *http.Request) {
	if !s.ready.ok.Load() {
		writeError(w, http.StatusServiceUnavailable, "starting: waiting for redis and postgres")
		return
	}
	w.WriteHeader(http.StatusOK)
}

// dependencyDown reports whether err means Redis or Postgres could not be
// reached (connection refused or reset, dial timeout, pgx connect error).
func dependencyDown(err error) bool {
	if err == nil {
		return false
	}
	var ce *pgconn.ConnectError
	if errors.As(err, &ce) {
		return true
	}
	if errors.Is(err, syscall.ECONNREFUSED) || errors.Is(err, syscall.ECONNRESET) {
		return true
	}
	var op *net.OpError
	return errors.As(err, &op) && op.Op == "dial"
}
