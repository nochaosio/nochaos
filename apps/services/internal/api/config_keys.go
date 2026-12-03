package api

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/internal/tokens"
)

// Configuration keys (docs/config-as-code.md): CI sends "Bearer cfg_..." to
// export, plan and, with the write scope, apply. A key acts as the member who
// created it, never above that member's current role (checked on every call,
// so removing the member stops the key), and only on /api/config/* (never the
// key routes themselves).

const configKeyCallsPerMinute = 120

// configKeyExpiryDays are the lifetimes a new key can have (0: never expires,
// for CI that rotates keys itself).
var configKeyExpiryDays = map[int]bool{0: true, 30: true, 90: true, 365: true}

// configKeyAllowed reports whether a configuration key may make this call.
func configKeyAllowed(method, path string, write bool) (bool, string) {
	if strings.HasPrefix(path, "/api/config/keys") || !strings.HasPrefix(path, "/api/config/") {
		return false, "configuration keys only call /api/config/export, schema, plan and apply"
	}
	if method == http.MethodPost && path == "/api/config/apply" && !write {
		return false, "this configuration key is read-only: create a key with the write scope to apply"
	}
	return true, ""
}

// configKeySession authenticates "Authorization: Bearer cfg_...". Revoked and
// expired keys are not found.
func (s *Server) configKeySession(r *http.Request) (Session, bool) {
	plain, ok := tokens.ConfigFromAuthorization(r.Header.Get("Authorization"))
	if !ok || s.configLookup == nil {
		return Session{}, false
	}
	t, err := s.configLookup(r.Context(), tokens.Hash(plain))
	if err != nil {
		if !errors.Is(err, store.ErrNotFound) {
			s.log.Warn("config key lookup", "err", err)
		}
		return Session{}, false
	}
	return Session{UserID: t.UserID, TenantID: t.TenantID, Username: t.CreatedBy, ConfigKey: true, ConfigKeyID: t.ID, ConfigWrite: t.Write}, true
}

// checkConfigKey applies what only configuration keys get: the routes, the
// scope and a rate limit per key. A read key never acts above member (plan
// needs member; apply is refused above). It writes the error and returns false.
func (s *Server) checkConfigKey(w http.ResponseWriter, r *http.Request, sess *Session) bool {
	sess.ReadOnly = false
	if !sess.ConfigWrite && store.RoleAtLeast(sess.Role, store.RoleMember) {
		sess.Role = store.RoleMember
	}
	if ok, msg := configKeyAllowed(r.Method, r.URL.Path, sess.ConfigWrite); !ok {
		writeError(w, http.StatusForbidden, msg)
		return false
	}
	if !s.allow(r.Context(), "cfgkey", sess.ConfigKeyID, configKeyCallsPerMinute, time.Minute) {
		w.Header().Set("Retry-After", "60")
		writeError(w, http.StatusTooManyRequests, fmt.Sprintf("this configuration key made more than %d calls in a minute; wait and try again", configKeyCallsPerMinute))
		return false
	}
	return true
}

// configKeysList answers GET /api/config/keys.
func (s *Server) configKeysList(w http.ResponseWriter, r *http.Request, sess Session) {
	list, err := s.store.ConfigTokens(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

// configKeyCreate answers POST /api/config/keys {name, write, expires_in_days}.
// The plaintext comes back once.
func (s *Server) configKeyCreate(w http.ResponseWriter, r *http.Request, sess Session) {
	var req struct {
		Name          string `json:"name"`
		Write         bool   `json:"write"`
		ExpiresInDays *int   `json:"expires_in_days"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if n := utf8.RuneCountInString(req.Name); n < 1 || n > 64 || strings.ContainsAny(req.Name, "<>\n\r") {
		writeError(w, http.StatusBadRequest, "name must be 1-64 characters, such as \"github actions\"")
		return
	}
	days := 90
	if req.ExpiresInDays != nil {
		days = *req.ExpiresInDays
	}
	if !configKeyExpiryDays[days] {
		writeError(w, http.StatusBadRequest, "expires_in_days must be 30, 90, 365 or 0 (never)")
		return
	}
	ctx := s.auditCtx(r, sess, "config_key.create", auditTarget{Type: "config_key", Label: req.Name},
		map[string]any{"write": req.Write, "expires_in_days": days})
	tok, plain, err := s.store.CreateConfigToken(ctx, sess.TenantID, sess.UserID, req.Name, req.Write, time.Duration(days)*24*time.Hour)
	switch {
	case errors.Is(err, store.ErrConfigTokenLimit):
		writeError(w, http.StatusConflict, err.Error())
		return
	case errors.Is(err, store.ErrTenantInactive):
		writeError(w, http.StatusForbidden, err.Error())
		return
	case err != nil:
		s.internalError(w, err)
		return
	}
	s.auditFlush(ctx)
	writeJSON(w, http.StatusCreated, map[string]any{"token": tok, "plain": plain})
}

// configKeyRevoke answers DELETE /api/config/keys/{id}.
func (s *Server) configKeyRevoke(w http.ResponseWriter, r *http.Request, sess Session) {
	owner := sess.UserID // a member revokes only their own keys, never an admin's CI key
	if store.RoleAtLeast(sess.Role, store.RoleAdmin) {
		owner = ""
	}
	err := s.store.RevokeConfigToken(r.Context(), sess.TenantID, r.PathValue("id"), owner)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "key not found or already revoked (a member revokes only the keys they created)")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	s.audit(r, sess, "config_key.revoke", auditTarget{Type: "config_key", ID: r.PathValue("id")}, nil)
	w.WriteHeader(http.StatusNoContent)
}
