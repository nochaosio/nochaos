package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
)

// backendStatusError is a tenant backend answering with a non-2xx status.
type backendStatusError struct {
	Backend string
	Code    int
}

func (e *backendStatusError) Error() string {
	return fmt.Sprintf("%s backend answered %d", e.Backend, e.Code)
}

// errQueryTimeout is a backend query cut by its time limit (the backend's
// own, like ClickHouse's max_execution_time, or the HTTP client's).
var errQueryTimeout = errors.New("query timed out")

// errQueryTooBroad is a backend refusing a query that would need more memory
// than it may use: VictoriaTraces answers 400 "cannot calculate [...], since
// it requires more than 25MB of memory" when a search matches too many
// traces. The backend is healthy; the question is too broad.
var errQueryTooBroad = errors.New("query matches too much data")

// isTimeout tells a slow query apart from a backend that is not answering.
func isTimeout(err error) bool {
	var ue *url.Error
	return errors.Is(err, errQueryTimeout) || errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &ue) && ue.Timeout())
}

// backendError answers a failed call to a tenant backend without exposing it:
// a transport error carries the backend's internal url (a cluster service
// name), which only goes to the server log. While a new account's stack
// starts, its backends refuse connections: that is a 503, not a 502. A query
// that ran out of time is a 504 that says so: the backend is up, the query
// (a long range, a text search) was too expensive.
//
// Errors the user can act on (a query that took too long, matched too much
// or that the backend explains as invalid) are 422: Cloudflare replaces the
// body of any 502 or 504 from the origin with its own page, and the message
// that says what to change would never reach the portal.
func (s *Server) backendError(w http.ResponseWriter, backend string, err error) {
	var ue *url.Error
	var st *backendStatusError
	switch {
	case isTimeout(err):
		s.log.Warn("backend query timed out", "backend", backend, "err", err)
		writeError(w, http.StatusUnprocessableEntity, backend+" query took too long; try a shorter time range or a more specific search")
	case errors.Is(err, errQueryTooBroad):
		s.log.Warn("backend query too broad", "backend", backend, "err", err)
		writeError(w, http.StatusUnprocessableEntity, "too many "+backend+" in this time range; narrow the time range or add filters")
	case errors.As(err, &ue):
		s.log.Warn("backend unavailable", "backend", backend, "err", err)
		w.Header().Set("Retry-After", "30")
		writeError(w, http.StatusServiceUnavailable, backend+" backend unavailable; a new account's stack can take a minute to start")
	case errors.As(err, &st):
		s.log.Warn("backend error", "backend", backend, "code", st.Code)
		writeError(w, http.StatusBadGateway, st.Error())
	default:
		// Query errors (ClickHouse explains a bad filter) are meant for the user.
		writeError(w, http.StatusUnprocessableEntity, err.Error())
	}
}
