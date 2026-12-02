//go:build integration

package api

import "testing"

// The default admin (admin / admin) must choose its own password before
// anything else, Grafana included; afterwards it is an ordinary owner.
func TestDefaultAdminMustChangePassword(t *testing.T) {
	srv, ts, _, _ := setupCommunity(t)
	ctx := t.Context()
	if created, err := srv.SetupDefaultAdmin(ctx); err != nil || !created {
		t.Fatalf("default admin: created=%v err=%v", created, err)
	}
	if created, err := srv.SetupDefaultAdmin(ctx); err != nil || created {
		t.Fatalf("default admin twice: created=%v err=%v", created, err)
	}
	anon := newClient(t, ts.URL)
	var status struct{ Required bool }
	if code := anon.do("GET", "/api/setup", nil, &status); code != 200 || status.Required {
		t.Fatalf("setup status with the default admin: %d %+v", code, status)
	}

	c := newClient(t, ts.URL)
	if code := c.do("POST", "/api/auth/login", map[string]string{"login": "admin", "password": "admin"}, nil); code != 200 {
		t.Fatalf("sign-in admin/admin: %d", code)
	}
	var me struct {
		User struct {
			Username           string `json:"username"`
			MustChangePassword bool   `json:"must_change_password"`
		} `json:"user"`
		Role string `json:"role"`
	}
	if code := c.do("GET", "/api/me", nil, &me); code != 200 || !me.User.MustChangePassword || me.Role != "owner" || me.User.Username != "admin" {
		t.Fatalf("me before the change: %d %+v", code, me)
	}
	// Everything else is refused until the password changes.
	for _, path := range []string{"/api/tokens", "/api/members", "/grafana/api/health"} {
		var out struct {
			PasswordChangeRequired bool `json:"password_change_required"`
		}
		if code := c.do("GET", path, nil, &out); code != 403 || !out.PasswordChangeRequired {
			t.Fatalf("GET %s before the change: %d %+v, want 403 password_change_required", path, code, out)
		}
	}
	// The new password follows the policy and is not the current one.
	for _, bad := range []map[string]string{
		{"current_password": "wrong", "new_password": "a-long-password"},
		{"current_password": "admin", "new_password": "admin"},
		{"current_password": "admin", "new_password": "short"},
	} {
		if code := c.do("POST", "/api/auth/password", bad, nil); code != 400 {
			t.Fatalf("password change %v: %d, want 400", bad, code)
		}
	}
	if code := c.do("POST", "/api/auth/password", map[string]string{"current_password": "admin", "new_password": "a-long-password"}, nil); code != 204 {
		t.Fatalf("password change: %d", code)
	}
	// This browser goes on with a fresh session; admin/admin no longer works.
	if code := c.do("GET", "/api/me", nil, &me); code != 200 || me.User.MustChangePassword {
		t.Fatalf("me after the change: %d %+v", code, me)
	}
	if code := c.do("GET", "/api/tokens", nil, nil); code != 200 {
		t.Fatalf("tokens after the change: %d", code)
	}
	// The first run makes production and synthetic (demo and test data).
	var envs []struct{ Name string }
	code := c.do("GET", "/api/environments", nil, &envs)
	names := map[string]bool{}
	for _, e := range envs {
		names[e.Name] = true
	}
	if code != 200 || len(envs) != 2 || !names["production"] || !names["synthetic"] {
		t.Fatalf("environments of a first run: %d %+v", code, envs)
	}
	if code := newClient(t, ts.URL).do("POST", "/api/auth/login", map[string]string{"login": "admin", "password": "admin"}, nil); code != 401 {
		t.Fatalf("admin/admin after the change: %d, want 401", code)
	}
	if code := newClient(t, ts.URL).do("POST", "/api/auth/login", map[string]string{"login": "admin", "password": "a-long-password"}, nil); code != 200 {
		t.Fatalf("admin with the new password: %d", code)
	}
}

// GET /api/boot is public and says, per component, ok or starting.
func TestBootStatus(t *testing.T) {
	srv, ts, _, _ := setupCommunity(t)
	var boot struct {
		Ready      bool
		Components []struct{ Component, Status string }
	}
	anon := newClient(t, ts.URL)
	if code := anon.do("GET", "/api/boot", nil, &boot); code != 200 || boot.Ready {
		t.Fatalf("boot before the first run: %d %+v", code, boot)
	}
	byName := map[string]string{}
	for _, c := range boot.Components {
		byName[c.Component] = c.Status
	}
	if byName["database"] != "starting" || byName["cache"] != "ok" || byName["metrics"] == "" {
		t.Fatalf("boot components: %v", byName)
	}
	if _, err := srv.SetupDefaultAdmin(t.Context()); err != nil {
		t.Fatal(err)
	}
	srv.bootState.last = nil // past the cache
	if code := anon.do("GET", "/api/boot", nil, &boot); code != 200 {
		t.Fatalf("boot: %d", code)
	}
	for _, c := range boot.Components {
		if c.Component == "database" && c.Status != "ok" {
			t.Fatalf("database after the first run: %s", c.Status)
		}
	}
}
