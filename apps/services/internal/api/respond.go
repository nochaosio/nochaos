package api

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nochaosio/nochaos/apps/services/internal/httpkit"
)

// JSON in and out goes through httpkit, shared with rum-collector.

func writeJSON(w http.ResponseWriter, code int, v any) { httpkit.WriteJSON(w, code, v) }

func writeError(w http.ResponseWriter, code int, msg string) { httpkit.WriteError(w, code, msg) }

func readJSON(r *http.Request, v any) error { return httpkit.ReadJSON(r, v) }

// malformedID tells whether the database refused a value as malformed: an id
// that is not a uuid, a number out of range, a text with an invalid byte.
func malformedID(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && (pg.Code == "22P02" || pg.Code == "22003" || pg.Code == "22021")
}

func (s *Server) internalError(w http.ResponseWriter, err error) {
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == "P0001" && pg.Detail == "plan_change_preparing" {
		writeError(w, http.StatusConflict, pg.Message)
		return
	}
	// An id in the path that is not a well-formed id (a uuid column asked for
	// "x", a number out of range) or a text with a byte the database refuses:
	// the caller's mistake, not ours. Nothing with that id can exist.
	if malformedID(err) {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	if dependencyDown(err) {
		// 503, not 502/504: Cloudflare replaces the body of those, and the
		// portal must show this message (qa/scenarios FINDINGS).
		s.log.Warn("dependency unreachable", "err", err)
		w.Header().Set("Retry-After", "30")
		writeError(w, http.StatusServiceUnavailable, "nochaos is starting or a service is unavailable: try again in a minute")
		return
	}
	s.log.Error("internal error", "err", err)
	writeError(w, http.StatusInternalServerError, "internal error")
}

func jsonMarshal(v any) ([]byte, error) { return json.Marshal(v) }
