package api

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/internal/ttlcache"
)

type Session struct {
	ID       string
	UserID   string
	TenantID string
	Username string
	// ReadOnly: a shared read-only user's session (users.read_only), always
	// a viewer.
	ReadOnly bool
	Role     string // role in TenantID, checked on every request
	// MFA: the session was opened with a second factor, or enrolled one.
	MFA bool
	// MustChangePassword: the default admin before its first password
	// change; requireSession allows almost nothing else (auth_password.go).
	MustChangePassword bool
	// MCP marks a call made with an MCP key (mcp.go) instead of a cookie.
	MCP        bool
	MCPTokenID string
	// MCPEnv is the only environment an MCP key reads ("" = all of them).
	MCPEnv string
	// ConfigKey marks a call made with a configuration key (config_keys.go);
	// ConfigWrite is its write scope (apply).
	ConfigKey   bool
	ConfigKeyID string
	ConfigWrite bool
}

func randomHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

// newSession opens a session; extra are more field/value pairs of its hash
// (such as "mfa", "1").
func (s *Server) newSession(ctx context.Context, w http.ResponseWriter, u store.User, tenantID string, extra ...any) error {
	id := randomHex(32)
	key := keys.Session(id)
	pipe := s.rdb.TxPipeline()
	pipe.HSet(ctx, key, append([]any{"user", u.ID, "tenant", tenantID, "username", u.Username, sessionReadOnly, boolFlag(u.ReadOnly), sessionPasswordChange, boolFlag(u.MustChangePassword), "created", time.Now().Unix()}, extra...)...)
	ttl := sessionTTL
	if u.ReadOnly {
		ttl = sharedSessionTTL // anyone may open one: keep them short-lived
	}
	pipe.Expire(ctx, key, ttl)
	if !u.ReadOnly { // a shared user has thousands of sessions and no password to reset
		pipe.SAdd(ctx, keys.UserSessions(u.ID), id)
		pipe.Expire(ctx, keys.UserSessions(u.ID), sessionMaxAge)
	}
	if _, err := pipe.Exec(ctx); err != nil {
		return err
	}
	http.SetCookie(w, &http.Cookie{
		Name: cookieName, Value: id, Path: "/", MaxAge: int(ttl.Seconds()),
		HttpOnly: true, Secure: s.cfg.CookieSecure, SameSite: http.SameSiteLaxMode,
	})
	return nil
}

func (s *Server) endSessions(ctx context.Context, userID string) {
	ids, err := s.rdb.SMembers(ctx, keys.UserSessions(userID)).Result()
	if err != nil {
		s.log.Warn("end sessions", "user", userID, "err", err)
		return
	}
	pipe := s.rdb.TxPipeline()
	for _, id := range ids {
		pipe.Del(ctx, keys.Session(id))
	}
	pipe.Del(ctx, keys.UserSessions(userID))
	_, _ = pipe.Exec(ctx)
}

func (s *Server) session(r *http.Request) (Session, bool) {
	c, err := r.Cookie(cookieName)
	if err != nil || len(c.Value) != 64 {
		return Session{}, false
	}
	key := keys.Session(c.Value)
	vals, err := s.rdb.HGetAll(r.Context(), key).Result()
	if err != nil || vals["user"] == "" {
		return Session{}, false
	}
	// Absolute lifetime on top of the sliding one.
	if created, _ := strconv.ParseInt(vals["created"], 10, 64); created > 0 && time.Since(time.Unix(created, 0)) > sessionMaxAge {
		s.rdb.Del(r.Context(), key)
		return Session{}, false
	}
	ro, ok := vals[sessionReadOnly]
	if !ok {
		// A session opened before the field existed: the user says.
		if ro, ok = s.legacyReadOnly(r.Context(), key, vals["user"]); !ok {
			return Session{}, false
		}
	}
	ttl := sessionTTL
	if ro == "1" {
		ttl = sharedSessionTTL
	}
	s.rdb.Expire(r.Context(), key, ttl) // sliding expiration
	return Session{ID: c.Value, UserID: vals["user"], TenantID: vals["tenant"], Username: vals["username"], ReadOnly: ro == "1", MFA: vals["mfa"] == "1",
		MustChangePassword: vals[sessionPasswordChange] == "1"}, true
}

// sessionReadOnly is the field of a session hash that marks a shared
// read-only user's session ("1").
const sessionReadOnly = "readonly"

func boolFlag(b bool) string {
	if b {
		return "1"
	}
	return "0"
}

// legacyReadOnly fills the read-only field of a session written before it
// existed, from the user's row, and stores it so it is asked only once. A
// user that cannot be read ends the session (ok false): a shared read-only
// session must never come back writable.
func (s *Server) legacyReadOnly(ctx context.Context, key, userID string) (string, bool) {
	if s.store == nil {
		return "0", true
	}
	u, err := s.store.UserByID(ctx, userID)
	if err != nil {
		return "", false
	}
	ro := boolFlag(u.ReadOnly)
	s.rdb.HSet(ctx, key, sessionReadOnly, ro)
	return ro, true
}

// tenantStatusTTL: requireSession reads the account status on every
// request through a short cache, so a busy page does not cost one tenant
// row read per call; a removal reaches every API replica within it (the
// replica that handles the deletion request drops its entry at once).
const tenantStatusTTL = 3 * time.Second

func newTenantStatusCache(s *Server) *ttlcache.Cache[string] {
	return ttlcache.New(ttlcache.Options[string]{TTL: tenantStatusTTL, MaxEntries: 50000, Load: func(ctx context.Context, tenant string) (string, error) {
		t, err := s.store.Tenant(ctx, tenant)
		return t.Status, err
	}})
}

func (s *Server) requireSession(h func(http.ResponseWriter, *http.Request, Session)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// The role is decided on the decoded path and the route on the
		// escaped one: an encoded slash could make them disagree.
		if encodedSlash(r) {
			writeError(w, http.StatusBadRequest, "encoded slashes are not allowed in API paths")
			return
		}
		sess, ok := s.session(r)
		if !ok {
			sess, ok = s.mcpSession(r)
		}
		if !ok {
			sess, ok = s.configKeySession(r)
		}
		if !ok {
			writeError(w, http.StatusUnauthorized, "not signed in")
			return
		}
		// The edition's own checks of its accounts (extension SessionCheck).
		if !s.sessionChecks(w, r, sess) {
			return
		}
		// Never serve cached memberships or embedded UIs for a removed account.
		if s.store != nil {
			status, err := s.tenantStatus.Get(r.Context(), sess.TenantID)
			if err != nil {
				s.internalError(w, err)
				return
			}
			if status == store.StatusSuspended || status == store.StatusDeleted {
				writeError(w, http.StatusForbidden, "account removed or suspended")
				return
			}
		}
		// The membership is checked on every request, so a removed member or
		// a lowered role takes effect within roleCacheTTL.
		role, err := s.roles.get(r.Context(), sess.TenantID, sess.UserID)
		if errors.Is(err, store.ErrNoAccess) {
			writeError(w, http.StatusForbidden, "you no longer have access to this account: sign in again")
			return
		}
		if err != nil {
			s.internalError(w, err)
			return
		}
		sess.Role = role
		// A shared read-only user can look, never change.
		if sess.ReadOnly {
			sess.Role = store.RoleViewer
		}
		if sess.MCP && !s.checkMCP(w, r, &sess) {
			return
		}
		if sess.ConfigKey && !s.checkConfigKey(w, r, &sess) {
			return
		}
		// The default admin chooses its own password before anything else
		// (auth_password.go), the embedded Grafana and Jaeger included.
		if sess.MustChangePassword && !passwordChangeExempt(r.Method, r.URL.Path) {
			writeJSON(w, http.StatusForbidden, map[string]any{
				"error":                    "choose a new password for this user first",
				"password_change_required": true,
			})
			return
		}
		// An account that requires a second factor sends members without
		// one to enrol (auth_mfa.go) before anything else.
		if !s.enforceMFAPolicy(w, r, sess) {
			return
		}
		// An access profile narrows the role per feature (profiles.go).
		if msg := s.profileDenied(r.Context(), sess, r.Method, r.URL.Path); msg != "" {
			writeError(w, http.StatusForbidden, msg)
			return
		}
		// A module switched off by a feature flag answers as if it did not
		// exist, before any role check: a 403 would tell it is there.
		if len(modulesFor(r.URL.Path)) > 0 {
			if _, off := moduleOff(r.URL.Path, s.modules(r.Context(), sess)); off {
				writeError(w, http.StatusNotFound, "this module is turned off for this account")
				return
			}
		}
		if need := s.requiredRole(r); !store.RoleAtLeast(sess.Role, need) {
			msg := "your role (" + sess.Role + ") cannot do this: ask an admin of the account"
			if sess.ReadOnly {
				msg = "this account is shared and read-only"
			}
			writeError(w, http.StatusForbidden, msg)
			return
		}
		if sess.MCP {
			s.serveMCP(w, r, sess, h)
			return
		}
		h(w, r, sess)
	}
}

// encodedSlash reports whether the request path carries %2F.
func encodedSlash(r *http.Request) bool {
	return strings.Contains(strings.ToLower(r.URL.RawPath), "%2f")
}
