package api

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

func TestRequiredRole(t *testing.T) {
	cases := []struct{ method, path, want string }{
		{"GET", "/api/red/services", store.RoleViewer},
		{"GET", "/api/members/invitations", store.RoleAdmin},
		{"POST", "/api/auth/logout", store.RoleViewer},
		{"POST", "/api/events/sql", store.RoleViewer},
		{"POST", "/api/alerts/preview", store.RoleViewer},
		{"POST", "/api/alerts", store.RoleMember},
		{"PUT", "/api/alerts/x", store.RoleMember},
		{"DELETE", "/api/alerts/x", store.RoleMember},
		{"POST", "/api/alertsx", store.RoleAdmin}, // prefix must end at a path segment
		{"POST", "/api/tokens", store.RoleAdmin},
		{"PUT", "/api/privacy", store.RoleAdmin},
		{"POST", "/api/members/invitations", store.RoleAdmin},
		{"DELETE", "/api/members/me", store.RoleViewer},
		{"PUT", "/api/account/security", store.RoleOwner},
		{"POST", "/api/some/write", store.RoleAdmin},             // writes default to admin (extensions declare their own)
		{"POST", "/grafana/api/dashboards/db", store.RoleViewer}, // Grafana enforces its own role
		{"PUT", "/api/dashboards/abc/star", store.RoleViewer},    // stars are personal
		{"DELETE", "/api/dashboards/abc/star", store.RoleViewer},
		{"PUT", "/api/dashboards/abc", store.RoleMember},
		{"PUT", "/api/dashboards/a/b/star", store.RoleMember},
		{"POST", "/api/dashboards/abc/versions/3/restore", store.RoleMember},
	}
	for _, c := range cases {
		if got := requiredRole(c.method, c.path); got != c.want {
			t.Errorf("%s %s: got %s want %s", c.method, c.path, got, c.want)
		}
	}
	// Unknown writes default to admin: new endpoints are safe by default.
	if requiredRole("POST", "/api/something-new") != store.RoleAdmin {
		t.Fatal("default must be admin")
	}
}

func TestRoleAtLeast(t *testing.T) {
	if !store.RoleAtLeast(store.RoleOwner, store.RoleAdmin) || store.RoleAtLeast(store.RoleMember, store.RoleAdmin) ||
		store.RoleAtLeast("", store.RoleViewer) || store.RoleAtLeast(store.RoleOwner, "bogus") {
		t.Fatal("role order")
	}
	if grafanaRole(store.RoleViewer) != "Viewer" || grafanaRole(store.RoleOwner) != "Editor" {
		t.Fatal("grafana roles")
	}
}

func TestRoleCache(t *testing.T) {
	calls := 0
	role, fail := store.RoleAdmin, false
	c := newRoleCache(func(context.Context, string, string) (string, error) {
		calls++
		if fail {
			return "", errors.New("db down")
		}
		if role == "" {
			return "", store.ErrNoAccess
		}
		return role, nil
	})
	now := time.Unix(0, 0)
	c.now = func() time.Time { return now }
	ctx := context.Background()
	if r, _ := c.get(ctx, "t", "u"); r != store.RoleAdmin {
		t.Fatal(r)
	}
	c.get(ctx, "t", "u")
	if calls != 1 {
		t.Fatal("must cache")
	}
	role = "" // removed from the account
	now = now.Add(roleCacheTTL)
	if _, err := c.get(ctx, "t", "u"); !errors.Is(err, store.ErrNoAccess) {
		t.Fatal("removal must apply after the TTL")
	}
	fail = true
	c.forget("t", "u")
	if _, err := c.get(ctx, "t", "u"); err == nil || errors.Is(err, store.ErrNoAccess) {
		t.Fatal("transient errors surface and are not cached")
	}
	fail, role = false, store.RoleViewer
	if r, _ := c.get(ctx, "t", "u"); r != store.RoleViewer {
		t.Fatal("transient error must not be cached")
	}
}

func TestValidOrgName(t *testing.T) {
	for s, ok := range map[string]bool{"Acme": true, "Açaí & Cia Ltda.": true, "A": false, strings.Repeat("x", 81): false,
		"bad\nname": false, "<script>": false} {
		if validOrgName(s) != ok {
			t.Errorf("%q", s)
		}
	}
}

func TestEncodedSlashRefused(t *testing.T) {
	s := &Server{}
	called := false
	h := s.requireSession(func(http.ResponseWriter, *http.Request, Session) { called = true })
	for _, p := range []string{"/api/dashboards/X%2Fstar", "/api/dashboards/X%2fstar"} {
		r := httptest.NewRequest(http.MethodPut, p, nil)
		w := httptest.NewRecorder()
		h(w, r)
		if w.Code != http.StatusBadRequest || called {
			t.Errorf("%s: status %d, handler called %v; want 400 before any session lookup", p, w.Code, called)
		}
	}
}
