//go:build integration

package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/open-feature/go-sdk/openfeature"
	"github.com/open-feature/go-sdk/openfeature/memprovider"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
)

// bearer calls the API with an MCP key instead of the cookie.
func bearer(t *testing.T, base, key, method, path, body string, out any) int {
	t.Helper()
	c := newClient(t, base)
	req, _ := http.NewRequest(method, base+path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if out != nil {
		_ = json.NewDecoder(resp.Body).Decode(out)
	}
	return resp.StatusCode
}

func TestMCPKeys(t *testing.T) {
	srv, ts, st, _ := setupIntegration(t)
	ctx := context.Background()
	signup := func() (*client, string, string) {
		c := newClient(t, ts.URL)
		n := uniq()
		var s struct{ Tenant, Token string }
		if code := c.do("POST", "/api/auth/signup", map[string]string{"email": n + "@example.com", "username": n, "password": "a-long-password"}, &s); code != 201 {
			t.Fatalf("signup: %d", code)
		}
		if _, err := st.Activate(ctx, s.Tenant); err != nil {
			t.Fatal(err)
		}
		return c, s.Tenant, s.Token
	}
	a, tenantA, ingestA := signup()
	b, tenantB, _ := signup()
	for _, tn := range []string{tenantA, tenantB} {
		if _, err := st.DB.Exec(ctx, `INSERT INTO error_groups (tenant_id, fingerprint, environment, service, operation, error_type, message, first_seen, last_seen, total)
			VALUES ($1, $2, 'production', 'payment', 'POST /charge', 'PaymentDeclined', 'card declined', now(), now(), 5)`, tn, "fp"+tn); err != nil {
			t.Fatal(err)
		}
		if _, err := st.DB.Exec(ctx, `INSERT INTO error_minutes (tenant_id, fingerprint, minute, count) VALUES ($1, $2, date_trunc('minute', now()), 5)`, tn, "fp"+tn); err != nil {
			t.Fatal(err)
		}
	}

	// The owner creates a key; its plaintext is shown once.
	var created struct {
		Token struct{ ID, Name, Display string }
		Plain string
		URL   string
	}
	if code := a.do("POST", "/api/mcp/tokens", map[string]string{"name": "claude laptop"}, &created); code != 201 {
		t.Fatalf("create: %d", code)
	}
	if !strings.HasPrefix(created.Plain, "mcp_") || created.URL != "http://portal/mcp" || created.Token.Display != created.Plain[:10] {
		t.Fatalf("created %+v", created)
	}
	if code := a.do("POST", "/api/mcp/tokens", map[string]string{"name": ""}, nil); code != 400 {
		t.Fatalf("empty name: %d", code)
	}
	key := created.Plain

	// It reads its own account, as a viewer.
	var who map[string]any
	if code := bearer(t, ts.URL, key, "GET", "/api/mcp/whoami", "", &who); code != 200 {
		t.Fatalf("whoami: %d", code)
	}
	if who["account"].(map[string]any)["id"] != tenantA || who["role"] != "viewer" || who["modules"].(map[string]any)["mcp"] != true {
		t.Fatalf("whoami %v", who)
	}
	var groups []map[string]any
	if code := bearer(t, ts.URL, key, "GET", "/api/errors?range=1h", "", &groups); code != 200 || len(groups) != 1 || groups[0]["fingerprint"] != "fp"+tenantA {
		t.Fatalf("errors over mcp: %d %v", code, groups)
	}
	// Never another account's data.
	if code := bearer(t, ts.URL, key, "GET", "/api/errors/fp"+tenantB, "", nil); code != 404 {
		t.Fatalf("other tenant's error: %d", code)
	}
	// Read-only, and never the account's secrets.
	for _, c := range []struct{ method, path, body string }{
		{"POST", "/api/alerts", `{"name":"x"}`},
		{"POST", "/api/mcp/tokens", `{"name":"more"}`},
		{"GET", "/api/mcp/tokens", ""},
		{"GET", "/api/tokens", ""},
		{"GET", "/api/members", ""},
		{"GET", "/api/me", ""},
		{"PUT", "/api/account/security", `{}`},
		{"DELETE", "/api/environments/production", ""},
	} {
		if code := bearer(t, ts.URL, key, c.method, c.path, c.body, nil); code != 403 {
			t.Errorf("%s %s with an MCP key: %d, want 403", c.method, c.path, code)
		}
	}
	// An ingestion key is not an MCP key, and an MCP key is not a session for B.
	if code := bearer(t, ts.URL, ingestA, "GET", "/api/mcp/whoami", "", nil); code != 401 {
		t.Fatalf("ingestion key on the API: %d", code)
	}
	var listB []map[string]any
	if b.do("GET", "/api/mcp/tokens", nil, &listB); len(listB) != 0 {
		t.Fatalf("B sees A's keys: %v", listB)
	}

	// The list shows the key as used; revoking it stops it at once.
	var list []map[string]any
	if code := a.do("GET", "/api/mcp/tokens", nil, &list); code != 200 || len(list) != 1 || list[0]["last_used_at"] == nil || list[0]["created_by"] == "" {
		t.Fatalf("list: %d %v", code, list)
	}
	if code := b.do("DELETE", "/api/mcp/tokens/"+created.Token.ID, nil, nil); code != 404 {
		t.Fatalf("B revoking A's key: %d", code)
	}
	if code := a.do("DELETE", "/api/mcp/tokens/"+created.Token.ID, nil, nil); code != 204 {
		t.Fatalf("revoke: %d", code)
	}
	if code := bearer(t, ts.URL, key, "GET", "/api/mcp/whoami", "", nil); code != 401 {
		t.Fatalf("revoked key: %d", code)
	}

	// With the flag off (the default in the cluster) the key gets nothing.
	if code := a.do("POST", "/api/mcp/tokens", map[string]string{"name": "second"}, &created); code != 201 {
		t.Fatalf("create second: %d", code)
	}
	if err := openfeature.SetNamedProviderAndWait(t.Name(), memprovider.NewInMemoryProvider(map[string]memprovider.InMemoryFlag{})); err != nil {
		t.Fatal(err)
	}
	srv.cfg.Features = features.New(openfeature.NewClient(t.Name()), time.Minute)
	off := httptest.NewServer(srv.Handler())
	defer off.Close()
	for _, path := range []string{"/api/mcp/whoami", "/api/errors?range=1h"} {
		if code := bearer(t, off.URL, created.Plain, "GET", path, "", nil); code != 404 {
			t.Fatalf("%s with mcp off: %d, want 404", path, code)
		}
	}
	// The portal hides the key screen too: its routes answer 404.
	if code := a.do("GET", "/api/mcp/tokens", nil, nil); code != 404 {
		t.Fatalf("key list with mcp off: %d", code)
	}
}
