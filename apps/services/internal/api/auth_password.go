package api

import (
	"context"
	"net/http"
	"sync"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/password"
)

// sessionPasswordChange is the field of a session hash that marks the
// default admin before its first password change (users.must_change_password).
const sessionPasswordChange = "pwchange"

// passwordChangeExempt: what a session that must change its password may
// still call, the portal's own view of the user and the change itself.
func passwordChangeExempt(method, path string) bool {
	switch method + " " + path {
	case "GET /api/me", "GET /api/features", "POST /api/auth/password":
		return true
	}
	return false
}

type passwordChangeReq struct {
	Current string `json:"current_password"`
	New     string `json:"new_password"`
}

// changePassword is a signed-in user's password change. It ends every
// session of the user and opens a new one for this browser, without the
// forced change of the default admin.
func (s *Server) changePassword(w http.ResponseWriter, r *http.Request, sess Session) {
	if sess.MCP || sess.ConfigKey || sess.ReadOnly {
		writeError(w, http.StatusForbidden, "only a signed-in user changes its own password")
		return
	}
	var req passwordChangeReq
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx := r.Context()
	if !s.allow(ctx, "password-change", sess.UserID, 10, time.Hour) {
		writeError(w, http.StatusTooManyRequests, "too many attempts, try again later")
		return
	}
	u, err := s.store.UserByID(ctx, sess.UserID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	// 400, not 401: a wrong current password does not end the session.
	if ok, _ := password.Verify(req.Current, u.PasswordHash); !ok {
		writeError(w, http.StatusBadRequest, "the current password is not right")
		return
	}
	if req.New == req.Current {
		writeError(w, http.StatusBadRequest, "choose a password different from the current one")
		return
	}
	hash, err := password.Hash(req.New)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.store.ChangePassword(ctx, u.ID, hash); err != nil {
		s.internalError(w, err)
		return
	}
	s.endSessions(ctx, u.ID)
	u.MustChangePassword = false
	var extra []any
	if sess.MFA {
		extra = append(extra, "mfa", "1")
	}
	if err := s.newSession(ctx, w, u, sess.TenantID, extra...); err != nil {
		s.internalError(w, err)
		return
	}
	s.auditUser(r, sess.TenantID, u, "auth.password_changed", nil)
	w.WriteHeader(http.StatusNoContent)
}

// ---------------------------------------------------------------------------
// Startup screen

// bootComponent is one line of the portal's startup screen: only a name and
// ok, starting or disabled, nothing about addresses or errors (the route is
// public).
type bootComponent struct {
	Component string `json:"component"`
	Status    string `json:"status"`
}

// bootCacheTTL: the startup screen polls every few seconds, possibly from
// several browsers; the probes run at most once per interval.
const bootCacheTTL = 2 * time.Second

type bootCache struct {
	mu   sync.Mutex
	at   time.Time
	last map[string]any
}

// boot answers whether the installation is ready to use: the database
// (migrated), the cache and every store and UI of the fixed stack. The
// portal shows it while the stack starts (community edition only).
func (s *Server) boot(w http.ResponseWriter, r *http.Request) {
	s.bootState.mu.Lock()
	defer s.bootState.mu.Unlock()
	if s.bootState.last == nil || time.Since(s.bootState.at) > bootCacheTTL {
		s.bootState.last, s.bootState.at = s.bootCheck(r.Context()), time.Now()
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, s.bootState.last)
}

func (s *Server) bootCheck(ctx context.Context) map[string]any {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	status := func(ok bool) string {
		if ok {
			return "ok"
		}
		return "starting"
	}
	// The organization exists once the migrations ran and the first run
	// (the default admin) is done.
	organized, err := s.store.Organized(ctx)
	out := []bootComponent{
		{"database", status(err == nil && organized)},
		{"cache", status(s.rdb.Ping(ctx).Err() == nil)},
	}
	for _, c := range s.probe(ctx, "", true) {
		st := c.Status
		if st == "down" {
			st = "starting"
		}
		out = append(out, bootComponent{c.Component, st})
	}
	ready := true
	for _, c := range out {
		if c.Status == "starting" {
			ready = false
		}
	}
	return map[string]any{"ready": ready, "components": out}
}
