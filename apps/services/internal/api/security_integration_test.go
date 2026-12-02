//go:build integration

package api

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// Regression tests for the API's security hardening.

func TestPasswordResetEndsSessionsAndTokensAreHashed(t *testing.T) {
	srv, ts, st, rdb := setupIntegration(t)
	ctx := context.Background()
	c, _ := signupClient(t, ts.URL)
	var me map[string]any
	c.do("GET", "/api/me", nil, &me)
	email := me["user"].(map[string]any)["email"].(string)
	stored, err := st.SetResetToken(ctx, email, "plain-reset-token-0123456789", timeIn(1))
	if err != nil || stored != email {
		t.Fatalf("set reset: %v %s", err, stored)
	}
	var raw string
	_ = st.DB.QueryRow(ctx, `SELECT reset_token FROM users WHERE email=$1`, email).Scan(&raw)
	if raw == "plain-reset-token-0123456789" || raw != store.HashSecret("plain-reset-token-0123456789") {
		t.Fatal("reset token must be stored hashed")
	}
	if code := newClient(t, ts.URL).do("POST", "/api/auth/reset", map[string]string{"token": "plain-reset-token-0123456789", "password": "a-brand-new-password"}, nil); code != 204 {
		t.Fatalf("reset: %d", code)
	}
	if code := c.do("GET", "/api/me", nil, nil); code != 401 {
		t.Fatalf("old session survived the reset: %d", code)
	}
	u, _ := st.UserByLogin(ctx, email)
	if n, _ := rdb.Exists(ctx, keys.UserSessions(u.ID)).Result(); n != 0 {
		t.Fatal("session index not cleared")
	}
	_ = srv
}

func TestLoginLimitCannotBeBypassedWithForwardedFor(t *testing.T) {
	_, ts, _, _ := setupIntegration(t)
	c, _ := signupClient(t, ts.URL)
	var me map[string]any
	c.do("GET", "/api/me", nil, &me)
	login := me["user"].(map[string]any)["username"].(string)
	code := 0
	for i := 0; i < maxLoginFail+1; i++ {
		body, _ := json.Marshal(map[string]string{"login": login, "password": "wrong-password-x"})
		req, _ := http.NewRequest("POST", ts.URL+"/api/auth/login", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		// A forged first hop changes on every try; the per-login counter still trips.
		req.Header.Set("X-Forwarded-For", "203.0.113."+itoa(i)+", 10.0.0.1")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		code = resp.StatusCode
		resp.Body.Close()
	}
	if code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 after %d failures, got %d", maxLoginFail, code)
	}
}

// One person's failed logins must not lock out everyone behind the same
// address (an office NAT): the per-address limit is for spraying only.
func TestFailedLoginsOfOneUserDoNotLockOutTheAddress(t *testing.T) {
	_, ts, _, _ := setupIntegration(t)
	try := func(login, pw string) int {
		body, _ := json.Marshal(map[string]string{"login": login, "password": pw})
		req, _ := http.NewRequest("POST", ts.URL+"/api/auth/login", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Forwarded-For", "198.51.100.7")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}
	a, _ := signupClient(t, ts.URL)
	b, _ := signupClient(t, ts.URL)
	var me map[string]any
	a.do("GET", "/api/me", nil, &me)
	loginA := me["user"].(map[string]any)["username"].(string)
	b.do("GET", "/api/me", nil, &me)
	loginB := me["user"].(map[string]any)["username"].(string)
	for i := 0; i < maxLoginFail; i++ {
		try(loginA, "wrong-password-x")
	}
	if code := try(loginA, "wrong-password-x"); code != http.StatusTooManyRequests {
		t.Fatalf("user A after %d failures: %d, want 429", maxLoginFail, code)
	}
	if code := try(loginB, "a-long-password"); code != http.StatusOK {
		t.Fatalf("user B behind the same address: %d, want 200", code)
	}
}

func timeIn(hours int) time.Time { return time.Now().Add(time.Duration(hours) * time.Hour) }

func itoa(i int) string { return strconv.Itoa(i) }
