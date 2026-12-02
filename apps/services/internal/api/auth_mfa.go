package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"rsc.io/qr"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/notify"
	"github.com/nochaosio/nochaos/apps/services/internal/password"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/internal/totp"
	"github.com/nochaosio/nochaos/apps/services/internal/ttlcache"
)

// Second factor (docs/security.md): TOTP (RFC 6238) with single-use recovery
// codes. With it on, POST /api/auth/login answers {mfa_required, mfa_token}
// instead of opening a session, and POST /api/auth/login/mfa opens it.

const (
	// mfaTokenTTL is how long the second step of a sign-in stays open.
	mfaTokenTTL = 5 * time.Minute
	// maxMFAFail wrong codes (or passwords on the 2FA settings) in
	// mfaFailWindow lock the user's second factor, like maxLoginFail.
	maxMFAFail    = 10
	mfaFailWindow = 15 * time.Minute
	// mfaIssuer is the name authenticator apps show next to the code.
	mfaIssuer = "nochaos"
	// mfaPolicyTTL: a change of the account policy reaches every API
	// replica within this time.
	mfaPolicyTTL = 5 * time.Second
)

// mfaKind is the additional data of the sealed TOTP secret, next to the
// user id: a secret copied to another user's row, or used as a channel URL,
// does not open.
const mfaKind = notify.Kind("totp")

var mfaTokenRe = regexp.MustCompile(`^[0-9a-f]{64}$`)

var errMFANotConfigured = errors.New("two-factor authentication is not configured on this platform (NOTIFY_KEY)")

func mfaFailKey(userID string) string { return keys.RateLimit("mfafail-user", userID) }

func hashMFAToken(tok string) string {
	sum := sha256.Sum256([]byte(tok))
	return hex.EncodeToString(sum[:])
}

func newMFAPolicyCache(s *Server) *ttlcache.Cache[bool] {
	return ttlcache.New(ttlcache.Options[bool]{TTL: mfaPolicyTTL, MaxEntries: 20000, Load: func(ctx context.Context, tenant string) (bool, error) {
		return s.store.RequireMFA(ctx, tenant)
	}})
}

// mfaExempt lists what a member without a second factor can still call in
// an account that requires one: who they are, the enrolment itself, and
// leaving for another account.
func mfaExempt(path string) bool {
	switch path {
	case "/api/me", "/api/features", "/api/account/switch", "/api/auth/verify/resend":
		return true
	}
	return path == "/api/auth/mfa" || strings.HasPrefix(path, "/api/auth/mfa/")
}

// enforceMFAPolicy answers 403 {mfa_enrolment_required} when the account
// requires a second factor and the signed-in user has none. Sessions opened
// with a second factor (or that enrolled) carry mfa=1 and skip the lookups.
func (s *Server) enforceMFAPolicy(w http.ResponseWriter, r *http.Request, sess Session) bool {
	if s.store == nil || sess.MFA || sess.MCP || sess.ConfigKey || sess.ReadOnly || mfaExempt(r.URL.Path) {
		return true
	}
	need, err := s.mfaPolicy.Get(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return false
	}
	if !need {
		return true
	}
	on, err := s.store.MFAEnabled(r.Context(), sess.UserID)
	if err != nil {
		s.internalError(w, err)
		return false
	}
	if on { // enrolled from another session: remember it on this one
		s.rdb.HSet(r.Context(), keys.Session(sess.ID), "mfa", "1")
		return true
	}
	writeJSON(w, http.StatusForbidden, map[string]any{
		"error":                  "this account requires two-factor authentication: turn it on in Settings, Security",
		"mfa_enrolment_required": true,
	})
	return false
}

// ---------------------------------------------------------------------------
// Sign-in, second step

// startMFALogin hands out the token of the second step, bound to the user.
func (s *Server) startMFALogin(ctx context.Context, w http.ResponseWriter, u store.User, login string) {
	tok := randomHex(32)
	key := keys.MFAToken(hashMFAToken(tok))
	pipe := s.rdb.TxPipeline()
	pipe.HSet(ctx, key, "user", u.ID, "login", login)
	pipe.Expire(ctx, key, mfaTokenTTL)
	if _, err := pipe.Exec(ctx); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"mfa_required": true, "mfa_token": tok, "expires_in": int(mfaTokenTTL.Seconds())})
}

type mfaLoginReq struct {
	MFAToken     string `json:"mfa_token"`
	Code         string `json:"code"`
	RecoveryCode string `json:"recovery_code"`
}

// mfaLocked reports whether the user's second factor is locked by wrong
// codes, or the client address by failed sign-ins.
func (s *Server) mfaLocked(ctx context.Context, userID, ip string) bool {
	if n, _ := s.rdb.Get(ctx, mfaFailKey(userID)).Int(); n >= maxMFAFail {
		return true
	}
	if ip != "" {
		if n, _ := s.rdb.Get(ctx, keys.RateLimit("loginfail-ip", ip)).Int(); n >= maxLoginFailIP {
			return true
		}
	}
	return false
}

// countMFAFailure counts a wrong code (or password) for the user, and for
// the address with the failed sign-ins. It returns the user's count.
func (s *Server) countMFAFailure(ctx context.Context, userID, ip string) int64 {
	pipe := s.rdb.TxPipeline()
	n := pipe.Incr(ctx, mfaFailKey(userID))
	pipe.Expire(ctx, mfaFailKey(userID), mfaFailWindow)
	if ip != "" {
		pipe.Incr(ctx, keys.RateLimit("loginfail-ip", ip))
		pipe.Expire(ctx, keys.RateLimit("loginfail-ip", ip), 15*time.Minute)
	}
	_, _ = pipe.Exec(ctx)
	return n.Val()
}

func (s *Server) loginMFA(w http.ResponseWriter, r *http.Request) {
	var req mfaLoginReq
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx := r.Context()
	if !mfaTokenRe.MatchString(req.MFAToken) {
		writeError(w, http.StatusUnauthorized, "this sign-in expired: sign in again")
		return
	}
	if (req.Code == "") == (req.RecoveryCode == "") {
		writeError(w, http.StatusBadRequest, "send either code or recovery_code")
		return
	}
	key := keys.MFAToken(hashMFAToken(req.MFAToken))
	vals, err := s.rdb.HGetAll(ctx, key).Result()
	if err != nil {
		s.internalError(w, err)
		return
	}
	userID := vals["user"]
	if userID == "" {
		writeError(w, http.StatusUnauthorized, "this sign-in expired: sign in again")
		return
	}
	ip := s.clientIP(r)
	if s.mfaLocked(ctx, userID, ip) {
		writeError(w, http.StatusTooManyRequests, "too many failed attempts, try again in 15 minutes")
		return
	}
	u, err := s.store.UserByID(ctx, userID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	res, err := s.checkSecondFactor(ctx, u.ID, req.Code, req.RecoveryCode)
	if err != nil {
		s.mfaError(w, err)
		return
	}
	if !res.ok {
		if s.countMFAFailure(ctx, u.ID, ip) >= maxMFAFail {
			s.rdb.Del(ctx, key) // locked: this sign-in is over
		}
		writeError(w, http.StatusUnauthorized, "invalid code")
		return
	}
	// Single use: of two requests with the same token, one opens a session.
	if n, err := s.rdb.Del(ctx, key).Result(); err != nil || n != 1 {
		writeError(w, http.StatusUnauthorized, "this sign-in expired: sign in again")
		return
	}
	t, ok := s.loginAccount(ctx, w, u)
	if !ok {
		return
	}
	login := vals["login"]
	s.rdb.Del(ctx, mfaFailKey(u.ID), keys.RateLimit("loginfail-user", login), keys.RateLimit("loginfail-ipuser", ip+"|"+login))
	if err := s.newSession(ctx, w, u, t.ID, "mfa", "1"); err != nil {
		s.internalError(w, err)
		return
	}
	// The sign-in is complete only here: audit it like a password-only one
	// (docs/audit.md), saying which second factor was used.
	if !u.ReadOnly {
		factor := "totp"
		if res.recovery {
			factor = "recovery_code"
		}
		s.auditUser(r, t.ID, u, "auth.login", map[string]any{"mfa": factor})
	}
	out := map[string]any{"tenant": t.ID}
	if res.recovery {
		out["recovery_codes_left"] = res.left
		s.sendMail(u.Email, "A recovery code was used to sign in",
			fmt.Sprintf("Someone signed in to nochaos as %s with a recovery code. %d recovery codes are left.\n\nIf it was not you, reset your password now: %s/login\n", u.Username, res.left, s.cfg.PublicURL))
	}
	writeJSON(w, http.StatusOK, out)
}

type factorResult struct {
	ok       bool
	recovery bool
	left     int // recovery codes left, when one was used
}

// checkSecondFactor verifies a TOTP code (each time step once) or spends a
// recovery code. Errors are infrastructure failures, never a wrong code.
func (s *Server) checkSecondFactor(ctx context.Context, userID, code, recovery string) (factorResult, error) {
	m, err := s.store.MFA(ctx, userID)
	if errors.Is(err, store.ErrNotFound) {
		return factorResult{}, nil
	}
	if err != nil {
		return factorResult{}, err
	}
	if !m.Enabled {
		return factorResult{}, nil
	}
	if recovery != "" {
		used, err := s.store.UseRecoveryCode(ctx, userID, totp.HashRecoveryCode(userID, recovery))
		if err != nil || !used {
			return factorResult{}, err
		}
		return factorResult{ok: true, recovery: true, left: max(m.RecoveryLeft-1, 0)}, nil
	}
	key, err := s.openTOTPSecret(userID, m.Sealed)
	if err != nil {
		return factorResult{}, err
	}
	step, ok := totp.Verify(key, code, time.Now(), m.LastStep)
	if !ok {
		return factorResult{}, nil
	}
	won, err := s.store.UseTOTPStep(ctx, userID, step)
	if err != nil || !won {
		return factorResult{}, err
	}
	return factorResult{ok: true}, nil
}

func (s *Server) openTOTPSecret(userID string, sealed []byte) ([]byte, error) {
	if s.cfg.NotifyCipher == nil {
		return nil, errMFANotConfigured
	}
	secret, err := s.cfg.NotifyCipher.Open(userID, mfaKind, sealed)
	if err != nil {
		return nil, fmt.Errorf("open TOTP secret: %w", err)
	}
	return totp.DecodeSecret(secret)
}

func (s *Server) mfaError(w http.ResponseWriter, err error) {
	if errors.Is(err, errMFANotConfigured) {
		writeError(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	s.internalError(w, err)
}

// ---------------------------------------------------------------------------
// Settings of the signed-in user

// mfaSelf refuses the callers that have no second factor of their own: the
// shared read-only users and MCP keys.
func mfaSelf(w http.ResponseWriter, sess Session) bool {
	switch {
	case sess.MCP:
		writeError(w, http.StatusForbidden, "MCP keys cannot change two-factor authentication")
		return false
	case sess.ReadOnly:
		writeError(w, http.StatusForbidden, "this account is shared and read-only")
		return false
	}
	return true
}

func (s *Server) mfaStatus(w http.ResponseWriter, r *http.Request, sess Session) {
	if !mfaSelf(w, sess) {
		return
	}
	ctx := r.Context()
	out := map[string]any{"enabled": false, "pending": false, "recovery_codes_left": 0, "configured": s.cfg.NotifyCipher != nil}
	m, err := s.store.MFA(ctx, sess.UserID)
	switch {
	case err == nil:
		out["enabled"], out["pending"] = m.Enabled, !m.Enabled
		if m.Enabled {
			out["recovery_codes_left"] = m.RecoveryLeft
			out["enabled_at"] = m.EnabledAt
		}
	case !errors.Is(err, store.ErrNotFound):
		s.internalError(w, err)
		return
	}
	req, err := s.store.AccountsRequiringMFA(ctx, sess.UserID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if req == nil {
		req = []string{}
	}
	out["required_by"] = req
	writeJSON(w, http.StatusOK, out)
}

// checkOwnPassword verifies the caller's password; wrong ones count toward
// the same lock as wrong codes. It writes the error answer itself.
func (s *Server) checkOwnPassword(w http.ResponseWriter, r *http.Request, u store.User, pw string) bool {
	ctx := r.Context()
	ip := s.clientIP(r)
	if s.mfaLocked(ctx, u.ID, ip) {
		writeError(w, http.StatusTooManyRequests, "too many failed attempts, try again in 15 minutes")
		return false
	}
	if ok, _ := password.Verify(pw, u.PasswordHash); !ok {
		s.countMFAFailure(ctx, u.ID, ip)
		writeError(w, http.StatusUnauthorized, "wrong password")
		return false
	}
	return true
}

func (s *Server) mfaEnrol(w http.ResponseWriter, r *http.Request, sess Session) {
	if !mfaSelf(w, sess) {
		return
	}
	var req struct {
		Password string `json:"password"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if s.cfg.NotifyCipher == nil {
		writeError(w, http.StatusServiceUnavailable, errMFANotConfigured.Error())
		return
	}
	ctx := r.Context()
	u, err := s.store.UserByID(ctx, sess.UserID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if !s.checkOwnPassword(w, r, u, req.Password) {
		return
	}
	secret, err := totp.NewSecret()
	if err != nil {
		s.internalError(w, err)
		return
	}
	sealed, err := s.cfg.NotifyCipher.Seal(u.ID, mfaKind, secret)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if err := s.store.BeginMFA(ctx, u.ID, sealed); errors.Is(err, store.ErrMFAEnabled) {
		writeError(w, http.StatusConflict, err.Error())
		return
	} else if err != nil {
		s.internalError(w, err)
		return
	}
	uri := totp.URI(mfaIssuer, u.Email, secret)
	svg, err := qrSVG(uri)
	if err != nil {
		s.internalError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{"secret": secret, "otpauth_uri": uri, "qr_svg": svg})
}

func (s *Server) mfaConfirm(w http.ResponseWriter, r *http.Request, sess Session) {
	if !mfaSelf(w, sess) {
		return
	}
	var req struct {
		Code string `json:"code"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx := r.Context()
	ip := s.clientIP(r)
	if s.mfaLocked(ctx, sess.UserID, ip) {
		writeError(w, http.StatusTooManyRequests, "too many failed attempts, try again in 15 minutes")
		return
	}
	m, err := s.store.MFA(ctx, sess.UserID)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusConflict, "start the set-up first")
		return
	} else if err != nil {
		s.internalError(w, err)
		return
	}
	if m.Enabled {
		writeError(w, http.StatusConflict, store.ErrMFAEnabled.Error())
		return
	}
	key, err := s.openTOTPSecret(sess.UserID, m.Sealed)
	if err != nil {
		s.mfaError(w, err)
		return
	}
	step, ok := totp.Verify(key, req.Code, time.Now(), m.LastStep)
	if !ok {
		s.countMFAFailure(ctx, sess.UserID, ip)
		writeError(w, http.StatusBadRequest, "invalid code: check the time on your phone and type the current code")
		return
	}
	codes, hashes, err := newRecoveryCodes(sess.UserID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if err := s.store.EnableMFA(ctx, sess.UserID, step, hashes); errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusConflict, "this code was already used or the set-up changed: start again")
		return
	} else if err != nil {
		s.internalError(w, err)
		return
	}
	s.rdb.Del(ctx, mfaFailKey(sess.UserID))
	// This session proved the factor; every other one was opened without it.
	s.rdb.HSet(ctx, keys.Session(sess.ID), "mfa", "1")
	s.endOtherSessions(ctx, sess.UserID, sess.ID)
	s.audit(r, sess, "auth.mfa_enable", auditTarget{Type: "user", ID: sess.UserID}, nil)
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{"recovery_codes": codes})
}

func newRecoveryCodes(userID string) ([]string, []string, error) {
	codes, err := totp.NewRecoveryCodes(totp.RecoveryCodes)
	if err != nil {
		return nil, nil, err
	}
	hashes := make([]string, len(codes))
	for i, c := range codes {
		hashes[i] = totp.HashRecoveryCode(userID, c)
	}
	return codes, hashes, nil
}

type mfaProofReq struct {
	Password     string `json:"password"`
	Code         string `json:"code"`
	RecoveryCode string `json:"recovery_code"`
}

// proveFactor checks the password and a current code (or a recovery code)
// of the signed-in user, and writes the error answer itself.
func (s *Server) proveFactor(w http.ResponseWriter, r *http.Request, sess Session, req mfaProofReq) (store.User, bool) {
	ctx := r.Context()
	u, err := s.store.UserByID(ctx, sess.UserID)
	if err != nil {
		s.internalError(w, err)
		return u, false
	}
	on, err := s.store.MFAEnabled(ctx, u.ID)
	if err != nil {
		s.internalError(w, err)
		return u, false
	}
	if !on {
		writeError(w, http.StatusConflict, "two-factor authentication is off")
		return u, false
	}
	if (req.Code == "") == (req.RecoveryCode == "") {
		writeError(w, http.StatusBadRequest, "send the password and either code or recovery_code")
		return u, false
	}
	if !s.checkOwnPassword(w, r, u, req.Password) {
		return u, false
	}
	res, err := s.checkSecondFactor(ctx, u.ID, req.Code, req.RecoveryCode)
	if err != nil {
		s.mfaError(w, err)
		return u, false
	}
	if !res.ok {
		s.countMFAFailure(ctx, u.ID, s.clientIP(r))
		writeError(w, http.StatusUnauthorized, "invalid code")
		return u, false
	}
	return u, true
}

func (s *Server) mfaRecoveryCodes(w http.ResponseWriter, r *http.Request, sess Session) {
	if !mfaSelf(w, sess) {
		return
	}
	var req mfaProofReq
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if _, ok := s.proveFactor(w, r, sess, req); !ok {
		return
	}
	codes, hashes, err := newRecoveryCodes(sess.UserID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if err := s.store.ReplaceRecoveryCodes(r.Context(), sess.UserID, hashes); errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusConflict, "two-factor authentication is off")
		return
	} else if err != nil {
		s.internalError(w, err)
		return
	}
	s.audit(r, sess, "auth.mfa_recovery_codes", auditTarget{Type: "user", ID: sess.UserID}, nil)
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{"recovery_codes": codes})
}

func (s *Server) mfaDisable(w http.ResponseWriter, r *http.Request, sess Session) {
	if !mfaSelf(w, sess) {
		return
	}
	var req mfaProofReq
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx := r.Context()
	req2, err := s.store.AccountsRequiringMFA(ctx, sess.UserID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if len(req2) > 0 {
		writeError(w, http.StatusConflict, "two-factor authentication is required by "+strings.Join(req2, ", ")+": it cannot be turned off")
		return
	}
	u, ok := s.proveFactor(w, r, sess, req)
	if !ok {
		return
	}
	if err := s.store.DisableMFA(ctx, u.ID); err != nil {
		s.internalError(w, err)
		return
	}
	s.rdb.HSet(ctx, keys.Session(sess.ID), "mfa", "0")
	s.endOtherSessions(ctx, u.ID, sess.ID)
	s.audit(r, sess, "auth.mfa_disable", auditTarget{Type: "user", ID: u.ID, Label: u.Username}, nil)
	s.sendMail(u.Email, "Two-factor authentication turned off",
		"Two-factor authentication was turned off for "+u.Username+" on nochaos.\n\nIf it was not you, reset your password now: "+s.cfg.PublicURL+"/login\n")
	w.WriteHeader(http.StatusNoContent)
}

// ---------------------------------------------------------------------------
// Account policy

func (s *Server) accountSecurityGet(w http.ResponseWriter, r *http.Request, sess Session) {
	ctx := r.Context()
	need, err := s.store.RequireMFA(ctx, sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	without, err := s.store.MembersWithoutMFA(ctx, sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"require_mfa": need, "members_without_mfa": without})
}

// accountSecurityPut is the owner's switch (roles.go ownerPaths). The owner
// must use a second factor before requiring one from everybody else.
func (s *Server) accountSecurityPut(w http.ResponseWriter, r *http.Request, sess Session) {
	var req struct {
		RequireMFA *bool `json:"require_mfa"`
	}
	if err := readJSON(r, &req); err != nil || req.RequireMFA == nil {
		writeError(w, http.StatusBadRequest, "require_mfa (true or false) is required")
		return
	}
	ctx := r.Context()
	if *req.RequireMFA {
		on, err := s.store.MFAEnabled(ctx, sess.UserID)
		if err != nil {
			s.internalError(w, err)
			return
		}
		if !on {
			writeError(w, http.StatusConflict, "turn on two-factor authentication for your own user first")
			return
		}
	}
	if err := s.store.SetRequireMFA(ctx, sess.TenantID, *req.RequireMFA); err != nil {
		s.internalError(w, err)
		return
	}
	s.mfaPolicy.Delete(sess.TenantID)
	s.audit(r, sess, "account.security_update", auditTarget{Type: "account", ID: sess.TenantID}, map[string]any{"require_mfa": *req.RequireMFA})
	s.accountSecurityGet(w, r, sess)
}

// endOtherSessions ends every session of the user except keep.
func (s *Server) endOtherSessions(ctx context.Context, userID, keep string) {
	ids, err := s.rdb.SMembers(ctx, keys.UserSessions(userID)).Result()
	if err != nil {
		s.log.Warn("end sessions", "user", userID, "err", err)
		return
	}
	pipe := s.rdb.TxPipeline()
	for _, id := range ids {
		if id == keep {
			continue
		}
		pipe.Del(ctx, keys.Session(id))
		pipe.SRem(ctx, keys.UserSessions(userID), id)
	}
	_, _ = pipe.Exec(ctx)
}

// qrSVG draws the QR code of text as a small SVG (one path, 4-module quiet
// zone). rsc.io/qr encodes; the drawing stays here so the portal needs no
// QR library and the secret never leaves the API's answer.
func qrSVG(text string) (string, error) {
	c, err := qr.Encode(text, qr.M)
	if err != nil {
		return "", err
	}
	const quiet = 4
	n := c.Size + 2*quiet
	var b strings.Builder
	fmt.Fprintf(&b, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" shape-rendering="crispEdges" role="img" aria-label="QR code of the authenticator set-up">`, n, n)
	fmt.Fprintf(&b, `<rect width="%d" height="%d" fill="#fff"/><path fill="#000" d="`, n, n)
	for y := 0; y < c.Size; y++ {
		for x := 0; x < c.Size; x++ {
			if c.Black(x, y) {
				fmt.Fprintf(&b, "M%d %dh1v1h-1z", x+quiet, y+quiet)
			}
		}
	}
	b.WriteString(`"/></svg>`)
	return b.String(), nil
}
