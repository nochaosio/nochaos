//go:build integration

package api

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/audit"
	"github.com/nochaosio/nochaos/apps/services/internal/privacy"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

type auditPage struct {
	Events     []store.AuditEvent `json:"events"`
	NextCursor string             `json:"next_cursor"`
}

// countAudit counts the tenant's rows of one action.
func countAudit(t *testing.T, st *store.Store, tenant, action string) int {
	t.Helper()
	var n int
	if err := st.DB.QueryRow(context.Background(), `SELECT count(*) FROM audit_events WHERE tenant_id=$1 AND action=$2`, tenant, action).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// raw fetches a path and returns status and body as text.
func (c *client) raw(path string) (int, string, string) {
	c.t.Helper()
	resp, err := c.http.Get(c.base + path)
	if err != nil {
		c.t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, resp.Header.Get("Content-Type"), string(b)
}

func TestAuditKeyLifecycleWritesOneEventEach(t *testing.T) {
	_, ts, st, _ := setupIntegration(t)
	alice, tenant := signupClient(t, ts.URL)
	var me map[string]any
	alice.do("GET", "/api/me", nil, &me)
	email := me["user"].(map[string]any)["email"].(string)

	var created struct {
		Token store.Token
		Plain string
	}
	if code := alice.do("POST", "/api/tokens", map[string]string{"environment": "production"}, &created); code != 201 {
		t.Fatalf("create key: %d", code)
	}
	if n := countAudit(t, st, tenant, "api_key.create"); n != 1 {
		t.Fatalf("api_key.create rows: %d, want 1", n)
	}
	if code := alice.do("DELETE", "/api/tokens/"+created.Token.ID, nil, nil); code != 204 {
		t.Fatalf("revoke: %d", code)
	}
	if n := countAudit(t, st, tenant, "api_key.revoke"); n != 1 {
		t.Fatalf("api_key.revoke rows: %d, want 1", n)
	}
	// A failed change writes nothing.
	if code := alice.do("DELETE", "/api/tokens/"+created.Token.ID, nil, nil); code != 404 {
		t.Fatalf("revoke twice: %d", code)
	}
	if code := alice.do("POST", "/api/tokens", map[string]string{"environment": "nope"}, nil); code != 400 {
		t.Fatalf("unknown env: %d", code)
	}
	if countAudit(t, st, tenant, "api_key.revoke") != 1 || countAudit(t, st, tenant, "api_key.create") != 1 {
		t.Fatal("a refused change was audited")
	}

	var page auditPage
	if code := alice.do("GET", "/api/audit?action=api_key", nil, &page); code != 200 || len(page.Events) != 2 {
		t.Fatalf("list: %d %+v", code, page)
	}
	revoke, create := page.Events[0], page.Events[1] // newest first
	if revoke.Action != "api_key.revoke" || create.Action != "api_key.create" {
		t.Fatalf("order: %s, %s", revoke.Action, create.Action)
	}
	if create.TargetID != created.Token.ID || create.TargetType != "api_key" || create.ActorEmail != email ||
		create.ActorKind != audit.KindUser || create.IP == "" || create.ActorUserID == "" {
		t.Fatalf("create event: %+v", create)
	}
	if created.Plain == "" || strings.Contains(string(create.Details), created.Plain) {
		t.Fatalf("secret in details: %s", create.Details)
	}
	if revoke.TargetID != created.Token.ID {
		t.Fatalf("revoke target: %+v", revoke)
	}
}

func TestAuditPrivacyAlertsAndLogin(t *testing.T) {
	_, ts, st, _ := setupIntegration(t)
	alice, tenant := signupClient(t, ts.URL)
	var me map[string]any
	alice.do("GET", "/api/me", nil, &me)
	user := me["user"].(map[string]any)

	// Privacy: written in the policy's transaction, with a diff and no salt.
	var p privacy.Policy
	alice.do("GET", "/api/privacy", nil, &p)
	p.DropKeys = []string{"http.request.header.cookie"}
	if code := alice.do("PUT", "/api/privacy", p, nil); code != 200 {
		t.Fatalf("privacy put: %d", code)
	}
	if n := countAudit(t, st, tenant, "privacy.policy_update"); n != 1 {
		t.Fatalf("privacy rows: %d", n)
	}
	var details map[string]any
	var salt string
	if err := st.DB.QueryRow(context.Background(), `SELECT details FROM audit_events WHERE tenant_id=$1 AND action='privacy.policy_update'`, tenant).Scan(&details); err != nil {
		t.Fatal(err)
	}
	_ = st.DB.QueryRow(context.Background(), `SELECT policy->>'salt' FROM privacy_policies WHERE tenant_id=$1`, tenant).Scan(&salt)
	if added, _ := details["drop_keys_added"].([]any); len(added) != 1 || added[0] != "http.request.header.cookie" {
		t.Fatalf("privacy diff: %v", details)
	}
	if raw, _ := json.Marshal(details); salt == "" || strings.Contains(string(raw), salt) {
		t.Fatalf("salt %q leaked or missing: %s", salt, raw)
	}

	// Alert rule create, update and delete: one row each.
	rule := map[string]any{"name": "checkout errors", "kind": "apm", "op": ">", "threshold": 0.05, "window_s": 300, "for_s": 60,
		"severity": "critical", "enabled": true, "config": map[string]string{"service": "checkout", "metric": "error_rate"}}
	var created struct{ ID string }
	if code := alice.do("POST", "/api/alerts", rule, &created); code != 201 {
		t.Fatalf("alert create: %d", code)
	}
	rule["threshold"] = 0.1
	if code := alice.do("PUT", "/api/alerts/"+created.ID, rule, nil); code != 200 {
		t.Fatalf("alert update: %d", code)
	}
	if code := alice.do("DELETE", "/api/alerts/"+created.ID, nil, nil); code != 204 {
		t.Fatalf("alert delete: %d", code)
	}
	for _, a := range []string{"alert_rule.create", "alert_rule.update", "alert_rule.delete"} {
		if n := countAudit(t, st, tenant, a); n != 1 {
			t.Fatalf("%s rows: %d", a, n)
		}
	}
	var target string
	_ = st.DB.QueryRow(context.Background(), `SELECT target_id FROM audit_events WHERE tenant_id=$1 AND action='alert_rule.create'`, tenant).Scan(&target)
	if target != created.ID {
		t.Fatalf("alert target %q, want %q", target, created.ID)
	}

	// Sign-in: a wrong password and a right one, in the user's account.
	login := user["username"].(string)
	if code := newClient(t, ts.URL).do("POST", "/api/auth/login", map[string]string{"login": login, "password": "wrong-password"}, nil); code != 401 {
		t.Fatalf("bad login: %d", code)
	}
	if code := newClient(t, ts.URL).do("POST", "/api/auth/login", map[string]string{"login": login, "password": "a-long-password"}, nil); code != 200 {
		t.Fatalf("login: %d", code)
	}
	// The failure is written off the request path (same answer time for
	// known and unknown logins): wait for it.
	for i := 0; i < 100 && countAudit(t, st, tenant, "auth.login_failure") == 0; i++ {
		time.Sleep(20 * time.Millisecond)
	}
	if countAudit(t, st, tenant, "auth.login_failure") != 1 || countAudit(t, st, tenant, "auth.login") != 1 {
		t.Fatal("login events missing")
	}
	// An unknown login has no account to write to.
	if code := newClient(t, ts.URL).do("POST", "/api/auth/login", map[string]string{"login": "nobody" + uniq(), "password": "x-long-password"}, nil); code != 401 {
		t.Fatalf("unknown login: %d", code)
	}
}

func TestAuditRolesAndIsolation(t *testing.T) {
	srv, ts, st, _ := setupIntegration(t)
	mails := &captureMailer{msgs: map[string]string{}}
	srv.mailer = mails
	owner, tenant, _ := companySignup(t, ts.URL)

	// A user of another account joins as viewer.
	other, otherTenant := signupClient(t, ts.URL)
	var om map[string]any
	other.do("GET", "/api/me", nil, &om)
	otherEmail := om["user"].(map[string]any)["email"].(string)
	if code := owner.do("POST", "/api/members/invitations", map[string]string{"email": otherEmail, "role": "viewer"}, nil); code != 201 {
		t.Fatalf("invite: %d", code)
	}
	if code := other.do("POST", "/api/invitations/join", map[string]string{"token": mails.token(t, otherEmail)}, nil); code != 200 {
		t.Fatalf("join: %d", code)
	}
	if countAudit(t, st, tenant, "member.invite") != 1 || countAudit(t, st, tenant, "member.join") != 1 {
		t.Fatal("invite and join must be audited once each")
	}
	for _, path := range []string{"/api/audit", "/api/audit/export"} {
		if code := other.do("GET", path, nil, nil); code != 403 {
			t.Errorf("viewer %s: %d", path, code)
		}
	}
	// Promoted to member: still no audit log.
	var members struct{ Members []store.Member }
	owner.do("GET", "/api/members", nil, &members)
	var otherID string
	for _, m := range members.Members {
		if m.Email == otherEmail {
			otherID = m.UserID
		}
	}
	if code := owner.do("PUT", "/api/members/"+otherID, map[string]string{"role": "member"}, nil); code != 204 {
		t.Fatalf("promote: %d", code)
	}
	srv.roles.forget(tenant, otherID)
	for _, path := range []string{"/api/audit", "/api/audit/export"} {
		if code := other.do("GET", path, nil, nil); code != 403 {
			t.Errorf("member %s: %d", path, code)
		}
	}
	var rc auditPage
	owner.do("GET", "/api/audit?action=member.role_change", nil, &rc)
	if len(rc.Events) != 1 || rc.Events[0].TargetID != otherID || rc.Events[0].TargetLabel != otherEmail ||
		!strings.Contains(string(rc.Events[0].Details), `"to":"member"`) {
		t.Fatalf("role change event: %+v", rc.Events)
	}
	// Admin reads it.
	if code := owner.do("PUT", "/api/members/"+otherID, map[string]string{"role": "admin"}, nil); code != 204 {
		t.Fatalf("make admin: %d", code)
	}
	srv.roles.forget(tenant, otherID)
	if code := other.do("GET", "/api/audit", nil, nil); code != 200 {
		t.Fatalf("admin reads the log: %d", code)
	}

	// Isolation: back in their own account, the user sees only its rows.
	if code := other.do("POST", "/api/account/switch", map[string]string{"tenant": otherTenant}, nil); code != 200 {
		t.Fatalf("switch: %d", code)
	}
	var own auditPage
	if code := other.do("GET", "/api/audit?limit=200", nil, &own); code != 200 {
		t.Fatalf("own log: %d", code)
	}
	for _, e := range own.Events {
		if strings.HasPrefix(e.Action, "member.") {
			t.Fatalf("event of another account leaked: %+v", e)
		}
	}
	var n int
	_ = st.DB.QueryRow(context.Background(), `SELECT count(*) FROM audit_events WHERE tenant_id=$1`, otherTenant).Scan(&n)
	if n != len(own.Events) {
		t.Fatalf("own log has %d rows, table %d", len(own.Events), n)
	}

	// Removal is audited with the member's address.
	if code := owner.do("DELETE", "/api/members/"+otherID, nil, nil); code != 204 {
		t.Fatalf("remove: %d", code)
	}
	if countAudit(t, st, tenant, "member.remove") != 1 {
		t.Fatal("member.remove missing")
	}
}

func TestAuditPaginationAndExport(t *testing.T) {
	_, ts, st, _ := setupIntegration(t)
	alice, tenant := signupClient(t, ts.URL)
	ctx := context.Background()
	const total = 250
	for i := 0; i < total; i++ {
		if err := st.WriteAudit(ctx, audit.Event{TenantID: tenant, ActorKind: audit.KindSystem, Action: "test.bulk",
			TargetType: "thing", TargetID: fmt.Sprint(i), TargetLabel: "=cmd", Details: map[string]any{"i": i, "token": "secret-value"}}); err != nil {
			t.Fatal(err)
		}
	}
	seen := map[string]bool{}
	cursor, pages := "", 0
	for {
		var page auditPage
		path := "/api/audit?action=test.bulk&limit=1000"
		if cursor != "" {
			path += "&cursor=" + cursor
		}
		if code := alice.do("GET", path, nil, &page); code != 200 {
			t.Fatalf("page %d: %d", pages, code)
		}
		if len(page.Events) > store.MaxAuditPage {
			t.Fatalf("page of %d rows", len(page.Events))
		}
		for _, e := range page.Events {
			if seen[e.TargetID] {
				t.Fatalf("row %s on two pages", e.TargetID)
			}
			seen[e.TargetID] = true
			if strings.Contains(string(e.Details), "secret-value") {
				t.Fatalf("secret stored: %s", e.Details)
			}
		}
		pages++
		if page.NextCursor == "" {
			break
		}
		cursor = page.NextCursor
	}
	if len(seen) != total || pages != 2 {
		t.Fatalf("%d rows over %d pages, want %d over 2", len(seen), pages, total)
	}
	// Small pages walk the same rows.
	var small auditPage
	alice.do("GET", "/api/audit?action=test.bulk&limit=7", nil, &small)
	if len(small.Events) != 7 || small.NextCursor == "" || small.Events[0].TargetID != fmt.Sprint(total-1) {
		t.Fatalf("small page: %d rows, next %q", len(small.Events), small.NextCursor)
	}
	if code := alice.do("GET", "/api/audit?cursor=not-a-cursor", nil, nil); code != 400 {
		t.Fatalf("bad cursor: %d", code)
	}
	if code := alice.do("GET", "/api/audit?from=nope", nil, nil); code != 400 {
		t.Fatalf("bad date: %d", code)
	}

	code, ctype, body := alice.raw("/api/audit/export?action=test.bulk")
	if code != 200 || !strings.HasPrefix(ctype, "text/csv") {
		t.Fatalf("export: %d %s", code, ctype)
	}
	rows, err := csv.NewReader(strings.NewReader(body)).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != total+1 || rows[0][0] != "at" || rows[1][7] != "'=cmd" {
		t.Fatalf("csv: %d rows, header %v, first %v", len(rows), rows[0], rows[1])
	}

	// Retention: a row past 400 days goes, a recent one stays.
	if _, err := st.DB.Exec(ctx, `UPDATE audit_events SET at = now() - interval '401 days' WHERE tenant_id=$1 AND target_id='0'`, tenant); err != nil {
		t.Fatal(err)
	}
	if _, err := st.PruneAudit(ctx); err != nil {
		t.Fatal(err)
	}
	if n := countAudit(t, st, tenant, "test.bulk"); n != total-1 {
		t.Fatalf("after prune: %d rows", n)
	}

	// The rows go with the account.
	if _, err := st.DB.Exec(ctx, `UPDATE tenants SET status='suspended' WHERE id=$1`, tenant); err != nil {
		t.Fatal(err)
	}
	if err := st.PurgeTenantData(ctx, tenant); err != nil {
		t.Fatal(err)
	}
	if n := countAudit(t, st, tenant, "test.bulk"); n != 0 {
		t.Fatalf("after purge: %d rows", n)
	}
}
