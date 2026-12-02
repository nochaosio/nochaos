//go:build integration

package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"
)

// Environment scope, expiry, audit and the module opt-in, against PostgreSQL.
func TestMCPKeyScopeExpiryAndAudit(t *testing.T) {
	_, ts, st, _ := setupIntegration(t)
	ctx := context.Background()
	c := newClient(t, ts.URL)
	n := uniq()
	var s struct{ Tenant string }
	if code := c.do("POST", "/api/auth/signup", map[string]string{"email": n + "@example.com", "username": n, "password": "a-long-password"}, &s); code != 201 {
		t.Fatalf("signup: %d", code)
	}
	if _, err := st.Activate(ctx, s.Tenant); err != nil {
		t.Fatal(err)
	}
	_ = st.CreateEnvironment(ctx, s.Tenant, "production")
	_ = st.CreateEnvironment(ctx, s.Tenant, "staging")
	for _, env := range []string{"production", "staging"} {
		if _, err := st.DB.Exec(ctx, `INSERT INTO error_groups (tenant_id, fingerprint, environment, service, operation, error_type, message, first_seen, last_seen, total)
			VALUES ($1, $2, $3, 'payment', 'POST /charge', 'PaymentDeclined', 'card declined', now(), now(), 5)`, s.Tenant, "fp-"+env+s.Tenant, env); err != nil {
			t.Fatal(err)
		}
		if _, err := st.DB.Exec(ctx, `INSERT INTO error_minutes (tenant_id, fingerprint, minute, count) VALUES ($1, $2, date_trunc('minute', now()), 5)`, s.Tenant, "fp-"+env+s.Tenant); err != nil {
			t.Fatal(err)
		}
	}
	if code := c.do("POST", "/api/mcp/tokens", map[string]any{"name": "x", "environment": "nope", "expires_in_days": 7}, nil); code != 400 {
		t.Fatalf("unknown environment: %d", code)
	}
	var created struct {
		Token struct {
			ID          string     `json:"id"`
			Environment string     `json:"environment"`
			ExpiresAt   *time.Time `json:"expires_at"`
		}
		Plain string
	}
	if code := c.do("POST", "/api/mcp/tokens", map[string]any{"name": "prod only", "environment": "production", "expires_in_days": 7}, &created); code != 201 {
		t.Fatalf("create: %d", code)
	}
	if created.Token.Environment != "production" || created.Token.ExpiresAt == nil || time.Until(*created.Token.ExpiresAt) < 6*24*time.Hour || time.Until(*created.Token.ExpiresAt) > 8*24*time.Hour {
		t.Fatalf("created %+v", created.Token)
	}
	key := created.Plain
	var who map[string]any
	if code := bearer(t, ts.URL, key, "GET", "/api/mcp/whoami", "", &who); code != 200 {
		t.Fatalf("whoami: %d", code)
	}
	if who["scope"].(map[string]any)["environment"] != "production" || len(who["environments"].([]any)) != 1 {
		t.Fatalf("whoami scope %v", who)
	}
	var groups []map[string]any
	if code := bearer(t, ts.URL, key, "GET", "/api/errors?range=1h", "", &groups); code != 200 || len(groups) != 1 || groups[0]["fingerprint"] != "fp-production"+s.Tenant {
		t.Fatalf("scoped errors: %d %v", code, groups)
	}
	if code := bearer(t, ts.URL, key, "GET", "/api/errors?range=1h&env=staging", "", nil); code != 403 {
		t.Fatalf("staging with a production key: %d", code)
	}
	// A list never widens a scoped key, even one that names its environment.
	for _, q := range []string{"env=production,staging", "env=staging,production", "env=production&env=staging"} {
		if code := bearer(t, ts.URL, key, "GET", "/api/errors?range=1h&"+q, "", nil); code != 403 {
			t.Fatalf("%s with a production key: %d", q, code)
		}
	}
	// The member's own session reads both environments with a list (SQL = ANY).
	var both []map[string]any
	if code := c.do("GET", "/api/errors?range=1h&env=staging,production", nil, &both); code != 200 || len(both) != 2 {
		t.Fatalf("errors env list: %d %v", code, both)
	}
	if code := c.do("GET", "/api/errors?range=1h&env=staging", nil, &both); code != 200 || len(both) != 1 || both[0]["fingerprint"] != "fp-staging"+s.Tenant {
		t.Fatalf("errors one env: %d %v", code, both)
	}
	if code := c.do("GET", "/api/errors?range=1h&env=staging,Bad", nil, nil); code != 400 {
		t.Fatalf("errors invalid env item: %d", code)
	}
	if code := bearer(t, ts.URL, key, "GET", "/api/errors/fp-staging"+s.Tenant, "", nil); code != 403 {
		t.Fatalf("an all-environment route with a scoped key: %d", code)
	}

	// The owner sees each call: key, tool, route, status; not the query.
	req, _ := http.NewRequest("GET", ts.URL+"/api/errors?range=1h&service=secret-filter", nil)
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("X-MCP-Tool", "list_errors")
	resp, err := http.DefaultClient.Do(req)
	if err != nil || resp.StatusCode != 200 {
		t.Fatalf("tool call: %v", err)
	}
	resp.Body.Close()
	var audit []map[string]any
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(100 * time.Millisecond) {
		audit = nil
		c.do("GET", "/api/mcp/audit", nil, &audit)
		if len(audit) >= 5 && audit[0]["tool"] == "list_errors" {
			break
		}
	}
	if len(audit) < 5 || audit[0]["tool"] != "list_errors" || audit[0]["route"] != "/api/errors" || audit[0]["token_name"] != "prod only" || audit[0]["status"].(float64) != 200 {
		t.Fatalf("audit %v", audit)
	}
	raw, _ := json.Marshal(audit)
	if strings.Contains(string(raw), "secret-filter") || strings.Contains(string(raw), "card declined") {
		t.Fatalf("the audit must not keep queries or answers: %s", raw)
	}

	// An expired key stops at once, and the list says when it expired.
	if _, err := st.DB.Exec(ctx, `UPDATE mcp_tokens SET expires_at = now() - interval '1 second' WHERE id=$1`, created.Token.ID); err != nil {
		t.Fatal(err)
	}
	if code := bearer(t, ts.URL, key, "GET", "/api/mcp/whoami", "", nil); code != 401 {
		t.Fatalf("expired key: %d", code)
	}
	var list []map[string]any
	if c.do("GET", "/api/mcp/tokens", nil, &list); len(list) != 1 || list[0]["expires_at"] == nil || list[0]["environment"] != "production" {
		t.Fatalf("list %v", list)
	}

	// Opt-in: what the flag rule of module.mcp reads.
	if got, err := st.SetModuleOptIn(ctx, s.Tenant, "mcp", true); err != nil || len(got) != 1 || got[0] != "mcp" {
		t.Fatalf("optin: %v %v", got, err)
	}
	if got, _ := st.SetModuleOptIn(ctx, s.Tenant, "mcp", true); len(got) != 1 {
		t.Fatalf("optin twice must not repeat: %v", got)
	}
	if got, _ := st.ModuleOptIn(ctx, s.Tenant); len(got) != 1 {
		t.Fatalf("read optin: %v", got)
	}
	if got, _ := st.SetModuleOptIn(ctx, s.Tenant, "mcp", false); len(got) != 0 {
		t.Fatalf("optout: %v", got)
	}
}
