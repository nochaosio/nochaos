package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/notify"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/internal/totp"
)

func mfaUnitServer(t *testing.T) (*Server, *miniredis.Miniredis, http.Handler) {
	t.Helper()
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	s := New(Config{}, nil, rdb, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	return s, mr, s.Handler()
}

func postJSON(h http.Handler, path, body, ip string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("POST", path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	if ip != "" {
		r.Header.Set("X-Forwarded-For", ip)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	return rec
}

// The second step answers before any database work when the token is
// malformed, unknown or expired, when the body is ambiguous, and when the
// user or the address is locked.
func TestLoginMFAStateMachine(t *testing.T) {
	s, mr, h := mfaUnitServer(t)
	ctx := context.Background()

	if rec := postJSON(h, "/api/auth/login/mfa", `{"mfa_token":"nope","code":"123456"}`, ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("malformed token: %d", rec.Code)
	}
	unknown := strings.Repeat("ab", 32)
	if rec := postJSON(h, "/api/auth/login/mfa", `{"mfa_token":"`+unknown+`","code":"123456"}`, ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("unknown token: %d", rec.Code)
	}
	if rec := postJSON(h, "/api/auth/login/mfa", `{"mfa_token":"`+unknown+`"}`, ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("no code: %d", rec.Code)
	}
	if rec := postJSON(h, "/api/auth/login/mfa", `{"mfa_token":"`+unknown+`","code":"1","recovery_code":"x"}`, ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("both code and recovery code: %d", rec.Code)
	}

	// startMFALogin hands a token bound to the user, stored only hashed,
	// short-lived; it opens no session.
	rec := httptest.NewRecorder()
	s.startMFALogin(ctx, rec, store.User{ID: "u-1"}, "ana")
	var out struct {
		MFARequired bool   `json:"mfa_required"`
		MFAToken    string `json:"mfa_token"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || !out.MFARequired || !mfaTokenRe.MatchString(out.MFAToken) {
		t.Fatalf("start: %d %s", rec.Code, rec.Body.String())
	}
	if len(rec.Result().Cookies()) != 0 {
		t.Fatal("the first step must not set a session cookie")
	}
	key := keys.MFAToken(hashMFAToken(out.MFAToken))
	if mr.HGet(key, "user") != "u-1" || mr.HGet(key, "login") != "ana" {
		t.Fatalf("token not bound to the user: %v", mr.Keys())
	}
	if mr.Exists(keys.MFAToken(out.MFAToken)) {
		t.Fatal("the token itself must not be a key")
	}
	if ttl := mr.TTL(key); ttl <= 0 || ttl > mfaTokenTTL {
		t.Fatalf("ttl %v", ttl)
	}

	// Locked user: 429 even with the right token, before any code check.
	if err := mr.Set(mfaFailKey("u-1"), strconv.Itoa(maxMFAFail)); err != nil {
		t.Fatal(err)
	}
	if rec := postJSON(h, "/api/auth/login/mfa", `{"mfa_token":"`+out.MFAToken+`","code":"123456"}`, ""); rec.Code != http.StatusTooManyRequests {
		t.Fatalf("locked user: %d", rec.Code)
	}
	mr.Del(mfaFailKey("u-1"))
	// Locked address (failed sign-ins from it): 429 too.
	if err := mr.Set(keys.RateLimit("loginfail-ip", "198.51.100.9"), strconv.Itoa(maxLoginFailIP)); err != nil {
		t.Fatal(err)
	}
	if rec := postJSON(h, "/api/auth/login/mfa", `{"mfa_token":"`+out.MFAToken+`","code":"123456"}`, "198.51.100.9"); rec.Code != http.StatusTooManyRequests {
		t.Fatalf("locked address: %d", rec.Code)
	}
	// The token survives the refusals (a typo does not restart the sign-in).
	if !mr.Exists(key) {
		t.Fatal("token dropped by a refused attempt")
	}
	// Expired: gone after its TTL.
	mr.FastForward(mfaTokenTTL + time.Second)
	if rec := postJSON(h, "/api/auth/login/mfa", `{"mfa_token":"`+out.MFAToken+`","code":"123456"}`, ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("expired token: %d", rec.Code)
	}
}

func TestMFAFailureCounter(t *testing.T) {
	s, mr, _ := mfaUnitServer(t)
	ctx := context.Background()
	for i := 1; i <= maxMFAFail; i++ {
		if locked := s.mfaLocked(ctx, "u-2", "203.0.113.1"); locked {
			t.Fatalf("locked after %d failures", i-1)
		}
		if n := s.countMFAFailure(ctx, "u-2", "203.0.113.1"); n != int64(i) {
			t.Fatalf("count %d, want %d", n, i)
		}
	}
	if !s.mfaLocked(ctx, "u-2", "") {
		t.Fatal("not locked after maxMFAFail failures")
	}
	if s.mfaLocked(ctx, "u-3", "") {
		t.Fatal("another user locked")
	}
	if ip, _ := mr.Get(keys.RateLimit("loginfail-ip", "203.0.113.1")); ip != strconv.Itoa(maxMFAFail) {
		t.Fatalf("address counter %q", ip)
	}
	mr.FastForward(mfaFailWindow + time.Second)
	if s.mfaLocked(ctx, "u-2", "") {
		t.Fatal("the lock must end after the window")
	}
}

func TestMFAPolicyExemptionsAndRoles(t *testing.T) {
	for _, p := range []string{"/api/me", "/api/auth/mfa", "/api/auth/mfa/enrol", "/api/auth/mfa/confirm", "/api/account/switch", "/api/features"} {
		if !mfaExempt(p) {
			t.Errorf("%s must stay reachable to enrol", p)
		}
	}
	for _, p := range []string{"/api/tokens", "/api/auth/mfaX", "/grafana/", "/api/members", "/api/account/security"} {
		if mfaExempt(p) {
			t.Errorf("%s must be blocked until enrolment", p)
		}
	}
	for _, p := range []string{"/api/auth/mfa/enrol", "/api/auth/mfa/confirm", "/api/auth/mfa/recovery-codes", "/api/auth/mfa/disable"} {
		if got := requiredRole("POST", p); got != store.RoleViewer {
			t.Errorf("%s: role %s, every member manages their own factor", p, got)
		}
	}
	if got := requiredRole("PUT", "/api/account/security"); got != store.RoleOwner {
		t.Errorf("account policy: role %s, want owner", got)
	}
	if mcpAllowed("POST", "/api/auth/mfa/disable") || mcpAllowed("GET", "/api/auth/mfa") {
		t.Error("MCP keys must not reach the second-factor routes")
	}
	// Shared read-only and MCP sessions are refused by the handlers themselves.
	for _, sess := range []Session{{ReadOnly: true}, {MCP: true}} {
		rec := httptest.NewRecorder()
		if mfaSelf(rec, sess) || rec.Code != http.StatusForbidden {
			t.Errorf("%+v: allowed", sess)
		}
	}
}

// The secret is sealed with the channel cipher, bound to the user id.
func TestTOTPSecretSealedPerUser(t *testing.T) {
	c, err := notify.NewCipher(strings.Repeat("ab", 32))
	if err != nil {
		t.Fatal(err)
	}
	s := &Server{cfg: Config{NotifyCipher: c}}
	secret, _ := totp.NewSecret()
	sealed, err := c.Seal("user-a", mfaKind, secret)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(sealed), secret) {
		t.Fatal("secret stored in clear")
	}
	key, err := s.openTOTPSecret("user-a", sealed)
	if err != nil || len(key) != totp.SecretBytes {
		t.Fatalf("open: %v", err)
	}
	if _, err := s.openTOTPSecret("user-b", sealed); err == nil {
		t.Fatal("a secret copied to another user opened")
	}
	if _, err := (&Server{}).openTOTPSecret("user-a", sealed); !errors.Is(err, errMFANotConfigured) {
		t.Fatalf("no key: %v", err)
	}
}

func TestQRSVG(t *testing.T) {
	svg, err := qrSVG(totp.URI(mfaIssuer, "ana@example.com", "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(svg, "<svg ") || !strings.HasSuffix(svg, "</svg>") || !strings.Contains(svg, "M4 4h1v1h-1z") {
		t.Fatalf("unexpected svg: %.200s", svg)
	}
	if strings.Count(svg, "<") != 4 {
		t.Fatalf("only svg, rect, path and the closing tag expected: %.200s", svg)
	}
}
