package api

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/password"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/pkg/extension"
)

const (
	// maxTokenAttemptsIP caps, per client address and hour, the requests that
	// redeem an emailed token and hash a new password (reset, invitation).
	maxTokenAttemptsIP = 30
	cookieName         = "oop_session"
	sessionTTL         = 7 * 24 * time.Hour
	// sessionMaxAge ends a session even if it is used every day.
	sessionMaxAge    = 30 * 24 * time.Hour
	sharedSessionTTL = 2 * time.Hour
	// Failed logins in 15 minutes. Per address and login: guessing one
	// account. Per login from any address: distributed guessing (high
	// enough that locking a victim out takes real effort). Per address over
	// any login: spraying, high enough that one person's typos never lock
	// out everyone behind the same NAT or office address.
	maxLoginFail     = 10
	maxLoginFailUser = 50
	maxLoginFailIP   = 100
)

// validOrgName accepts printable text without control characters.
func validOrgName(s string) bool { return extension.ValidOrgName(s) }

type loginReq struct {
	Login    string `json:"login"`
	Password string `json:"password"`
}

// clientIP is the address Envoy saw. Envoy runs with use_remote_address
// (and xff_num_trusted_hops 0), so it appends the address of the peer it
// accepted the connection from to X-Forwarded-For; every entry to the left
// of the ones the proxies appended comes from the client and can be forged.
// Config.XFFHops counts those proxy-appended entries (1: Envoy alone), so the
// client address is that many entries from the right, never the leftmost
// or whatever a client sent last. The API is only reachable through Envoy.
// Behind a tunnel (cloudflared) that entry is the tunnel's pod for every
// client, so Config.ClientIPHeader names a header the edge sets itself
// (CF-Connecting-IP: Cloudflare overwrites it, a client cannot forge it).
// That header is only as trustworthy as the hop that delivered it: when
// Config.TrustedProxies is set, it is honoured only if that hop (the peer
// Envoy saw) is one of them, so a client reaching the origin directly (a
// public VPS address, not through Cloudflare) cannot pick its own IP and
// dodge the per-address limits.
func (s *Server) clientIP(r *http.Request) string {
	peer := xffHop(r.Header.Values("X-Forwarded-For"), s.cfg.XFFHops)
	if peer == "" {
		peer, _, _ = net.SplitHostPort(r.RemoteAddr)
	}
	if h := s.cfg.ClientIPHeader; h != "" && s.trustedPeer(peer) {
		if ip := strings.TrimSpace(r.Header.Get(h)); net.ParseIP(ip) != nil {
			return ip
		}
	}
	return peer
}

// xffHop returns the X-Forwarded-For entry hops positions from the right
// (several header lines count as one list, in order). With fewer entries
// than hops the leftmost is returned: it was still written by a proxy.
// Anything that is not an IP address answers "" (the socket peer is used).
func xffHop(values []string, hops int) string {
	if hops <= 0 {
		hops = 1
	}
	var parts []string
	for _, v := range values {
		for _, p := range strings.Split(v, ",") {
			if p = strings.TrimSpace(p); p != "" {
				parts = append(parts, p)
			}
		}
	}
	if len(parts) == 0 {
		return ""
	}
	ip := parts[max(0, len(parts)-hops)]
	if net.ParseIP(ip) == nil {
		return ""
	}
	return ip
}

// trustedPeer reports whether the edge header may be read from a request
// delivered by peer. No list configured keeps the old behaviour (trust).
func (s *Server) trustedPeer(peer string) bool {
	if len(s.cfg.TrustedProxies) == 0 {
		return true
	}
	ip, err := netip.ParseAddr(peer)
	if err != nil {
		return false
	}
	ip = ip.Unmap()
	for _, p := range s.cfg.TrustedProxies {
		if p.Contains(ip) {
			return true
		}
	}
	return false
}

// ParseTrustedProxies reads a comma-separated list of CIDRs or addresses
// (CLIENT_IP_TRUSTED_PROXIES).
func ParseTrustedProxies(v string) ([]netip.Prefix, error) {
	var out []netip.Prefix
	for _, f := range strings.Split(v, ",") {
		f = strings.TrimSpace(f)
		if f == "" {
			continue
		}
		if !strings.Contains(f, "/") {
			a, err := netip.ParseAddr(f)
			if err != nil {
				return nil, fmt.Errorf("trusted proxy %q: %w", f, err)
			}
			out = append(out, netip.PrefixFrom(a.Unmap(), a.Unmap().BitLen()))
			continue
		}
		p, err := netip.ParsePrefix(f)
		if err != nil {
			return nil, fmt.Errorf("trusted proxy %q: %w", f, err)
		}
		out = append(out, p.Masked())
	}
	return out, nil
}

// allow counts one hit of name for subject in a fixed window and reports
// whether the limit still holds. Redis errors fail open (logins keep
// working when Redis hiccups) but are logged.
func (s *Server) allow(ctx context.Context, name, subject string, limit int, window time.Duration) bool {
	key := keys.RateLimit(name, subject)
	n, err := s.rdb.Incr(ctx, key).Result()
	if err != nil {
		s.log.Warn("rate limit", "name", name, "err", err)
		return true
	}
	if n == 1 {
		s.rdb.Expire(ctx, key, window)
	}
	return n <= int64(limit)
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	var req loginReq
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx := r.Context()
	login := strings.ToLower(strings.TrimSpace(req.Login))
	ip := s.clientIP(r)
	ipKey, userKey := keys.RateLimit("loginfail-ip", ip), keys.RateLimit("loginfail-user", login)
	pairKey := keys.RateLimit("loginfail-ipuser", ip+"|"+login)
	// Failures only count up; a correct password resets the login's counters.
	for k, limit := range map[string]int{pairKey: maxLoginFail, userKey: maxLoginFailUser, ipKey: maxLoginFailIP} {
		if n, _ := s.rdb.Get(ctx, k).Int(); n >= limit {
			writeError(w, http.StatusTooManyRequests, "too many failed attempts, try again in 15 minutes")
			return
		}
	}
	u, err := s.store.UserByLogin(ctx, strings.TrimSpace(req.Login))
	ok := false
	if err == nil {
		ok, _ = password.Verify(req.Password, u.PasswordHash)
	} else if errors.Is(err, store.ErrNotFound) {
		password.VerifyNothing(req.Password) // same timing as an existing login
	} else {
		s.internalError(w, err)
		return
	}
	if !ok {
		pipe := s.rdb.TxPipeline()
		for _, k := range []string{pairKey, ipKey, userKey} {
			pipe.Incr(ctx, k)
			pipe.Expire(ctx, k, 15*time.Minute)
		}
		_, _ = pipe.Exec(ctx)
		if err == nil {
			// Only a known user has accounts whose admins should see the attempt.
			s.auditUserAccountsAsync(r, u, "auth.login_failure", map[string]any{"reason": "invalid_password"})
		}
		writeError(w, http.StatusUnauthorized, "invalid credentials")
		return
	}
	t, ok := s.loginAccount(ctx, w, u)
	if !ok {
		return
	}
	// With a second factor on, the password only opens the second step
	// (auth_mfa.go): no session, and the failure counters stay until the
	// code is right.
	mfa, err := s.store.MFAEnabled(ctx, u.ID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if mfa {
		s.startMFALogin(ctx, w, u, login)
		return
	}
	s.rdb.Del(ctx, userKey, pairKey)
	if err := s.newSession(ctx, w, u, t.ID); err != nil {
		s.internalError(w, err)
		return
	}
	if !u.ReadOnly {
		s.auditUser(r, t.ID, u, "auth.login", nil)
	}
	writeJSON(w, http.StatusOK, map[string]string{"tenant": t.ID})
}

// loginAccount is the account a sign-in opens (the user's default one),
// refused when there is none or it was deleted. It writes the error itself.
func (s *Server) loginAccount(ctx context.Context, w http.ResponseWriter, u store.User) (store.Tenant, bool) {
	t, _, err := s.store.DefaultAccount(ctx, u.ID)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusForbidden, "your user is not a member of any account")
		return t, false
	}
	if err != nil {
		s.internalError(w, err)
		return t, false
	}
	if t.Status == store.StatusDeleted {
		writeError(w, http.StatusForbidden, "this account was deleted")
		return t, false
	}
	return t, true
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	if sess, ok := s.session(r); ok {
		s.rdb.Del(r.Context(), keys.Session(sess.ID))
	}
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: s.cfg.CookieSecure, SameSite: http.SameSiteLaxMode})
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) verifyEmail(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Token string `json:"token"`
	}
	if err := readJSON(r, &req); err != nil || req.Token == "" {
		writeError(w, http.StatusBadRequest, "token required")
		return
	}
	started, err := s.store.VerifyEmail(r.Context(), req.Token)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "invalid or already used link")
		return
	} else if err != nil {
		s.internalError(w, err)
		return
	}
	if started != "" {
		// The account starts now: Redis learns its status, authz accepts
		// the key once the stores are ready.
		ctx := r.Context()
		if t, err := s.store.Tenant(ctx, started); err == nil {
			if err := s.state.SetTenant(ctx, t.ID, t.Status, t.PlanID); err != nil {
				s.log.Warn("redis set tenant", "err", err) // Reconcile fixes it later
			}
		}
		s.m.Inc("oop_api_accounts_started_total")
		s.verified(ctx, started)
	}
	w.WriteHeader(http.StatusNoContent)
}

// resendVerification mails a new verification link to the caller's own
// address (a pending account only starts once it is confirmed).
func (s *Server) resendVerification(w http.ResponseWriter, r *http.Request, sess Session) {
	if !s.allow(r.Context(), "verify-resend", sess.UserID, 3, time.Hour) {
		writeError(w, http.StatusTooManyRequests, "too many attempts, try again later")
		return
	}
	verify := randomHex(24)
	email, err := s.store.SetVerifyToken(r.Context(), sess.UserID, verify)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusConflict, "email already verified")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	s.sendMail(email, "Verify your email",
		"Confirm your email address: "+s.cfg.PublicURL+"/verify?token="+verify+"\n")
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) forgot(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email string `json:"email"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if !s.allow(r.Context(), "forgot-ip", s.clientIP(r), 10, time.Hour) || !s.allow(r.Context(), "forgot-email", email, 3, time.Hour) {
		w.WriteHeader(http.StatusNoContent) // same answer: no enumeration, no mail bombing
		return
	}
	token := randomHex(24)
	stored, err := s.store.SetResetToken(r.Context(), email, token, time.Now().Add(time.Hour))
	if err == nil {
		s.sendMail(stored, "Reset your password",
			"Reset your password (valid for 1 hour): "+s.cfg.PublicURL+"/reset?token="+token+"\n")
	} else if !errors.Is(err, store.ErrNotFound) {
		s.internalError(w, err)
		return
	}
	// Same answer whether or not the email exists, to avoid account enumeration.
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) reset(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Token    string `json:"token"`
		Password string `json:"password"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	// Each attempt costs an argon2id hash before the token is checked: cap
	// it per address so one client cannot keep the hashing slots busy.
	if !s.allow(r.Context(), "token-ip", s.clientIP(r), maxTokenAttemptsIP, time.Hour) {
		writeError(w, http.StatusTooManyRequests, "too many attempts, try again later")
		return
	}
	hash, err := password.Hash(req.Password)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	userID, err := s.store.ResetPassword(r.Context(), req.Token, hash)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "invalid or expired link")
		return
	} else if err != nil {
		s.internalError(w, err)
		return
	}
	// A reset ends every existing session of the user.
	s.endSessions(r.Context(), userID)
	if u, err := s.store.UserByID(r.Context(), userID); err == nil {
		s.auditUserAccounts(r, u, "auth.password_change", map[string]any{"method": "reset_link"})
	}
	w.WriteHeader(http.StatusNoContent)
}
