package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/internal/tokens"
)

func TestConfigKeyAllowed(t *testing.T) {
	cases := []struct {
		method, path string
		write, ok    bool
	}{
		{"GET", "/api/config/export", false, true},
		{"GET", "/api/config/schema", false, true},
		{"POST", "/api/config/plan", false, true},
		{"POST", "/api/config/apply", false, false}, // read key cannot apply
		{"POST", "/api/config/apply", true, true},
		{"GET", "/api/config/keys", true, false}, // keys never manage keys
		{"POST", "/api/config/keys", true, false},
		{"DELETE", "/api/config/keys/x", true, false},
		{"GET", "/api/alerts", true, false}, // nothing outside /api/config
		{"POST", "/api/dashboards", true, false},
		{"GET", "/api/config", true, false},
	}
	for _, c := range cases {
		if ok, _ := configKeyAllowed(c.method, c.path, c.write); ok != c.ok {
			t.Errorf("%s %s write=%v: allowed=%v, want %v", c.method, c.path, c.write, ok, c.ok)
		}
	}
}

// A configuration key acts as its creator on /api/config only, never above
// member for a read key, and cannot reach other routes.
func TestConfigKeySession(t *testing.T) {
	s, _ := flowServer(t, "", true)
	plain, hash, _ := tokens.GenerateConfig()
	var saw Session
	s.configLookup = func(_ context.Context, h string) (store.ConfigToken, error) {
		if h != hash {
			return store.ConfigToken{}, store.ErrNotFound
		}
		return store.ConfigToken{ID: "k1", TenantID: "t1", UserID: "u1", CreatedBy: "alice", Write: false}, nil
	}
	h := s.requireSession(func(w http.ResponseWriter, _ *http.Request, sess Session) { saw = sess; w.WriteHeader(http.StatusOK) })
	call := func(method, path, auth string) int {
		req := httptest.NewRequest(method, path, strings.NewReader("{}"))
		req.Header.Set("Authorization", auth)
		rec := httptest.NewRecorder()
		h(rec, req)
		return rec.Code
	}
	if code := call("POST", "/api/config/plan", "Bearer "+plain); code != http.StatusOK {
		t.Fatalf("plan with read key: %d", code)
	}
	if !saw.ConfigKey || saw.Role != store.RoleMember || saw.TenantID != "t1" {
		t.Fatalf("session %+v: want a config key session capped at member", saw)
	}
	if code := call("POST", "/api/config/apply", "Bearer "+plain); code != http.StatusForbidden {
		t.Fatalf("apply with read key: %d, want 403", code)
	}
	if code := call("GET", "/api/alerts", "Bearer "+plain); code != http.StatusForbidden {
		t.Fatalf("other route with config key: %d, want 403", code)
	}
	wrong, _, _ := tokens.GenerateConfig()
	if code := call("GET", "/api/config/export", "Bearer "+wrong); code != http.StatusUnauthorized {
		t.Fatalf("unknown key: %d, want 401", code)
	}
}
