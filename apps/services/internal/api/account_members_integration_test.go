//go:build integration

package api

import (
	"regexp"
	"sync"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

type captureMailer struct {
	mu   sync.Mutex
	msgs map[string]string
}

func (m *captureMailer) Send(to, _, body string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.msgs[to] = body
	return nil
}

var tokenInBody = regexp.MustCompile(`token=([0-9a-f]{64})`)

func (m *captureMailer) token(t *testing.T, to string) string {
	t.Helper()
	for i := 0; i < 100; i++ {
		m.mu.Lock()
		body := m.msgs[to]
		m.mu.Unlock()
		if g := tokenInBody.FindStringSubmatch(body); g != nil {
			return g[1]
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("no invitation mail to %s", to)
	return ""
}

func companySignup(t *testing.T, base string) (*client, string, string) {
	t.Helper()
	c := newClient(t, base)
	name := "co" + uniq()
	var out struct{ Tenant string }
	if code := c.do("POST", "/api/auth/signup", map[string]string{"email": name + "@example.com", "username": name, "password": "a-long-password",
		"account_type": "company", "company": "Acme " + name}, &out); code != 201 {
		t.Fatalf("company signup: %d", code)
	}
	return c, out.Tenant, name
}

func TestCompanyMembersAndRoles(t *testing.T) {
	srv, ts, st, _ := setupIntegration(t)
	mails := &captureMailer{msgs: map[string]string{}}
	srv.mailer = mails
	owner, tenant, _ := companySignup(t, ts.URL)

	var me map[string]any
	owner.do("GET", "/api/me", nil, &me)
	if me["role"] != "owner" || me["tenant"].(map[string]any)["kind"] != "company" || me["tenant"].(map[string]any)["plan"] != "starter" {
		t.Fatalf("company account: %v", me)
	}

	// Collaboration is available to both account types.
	personal, _ := signupClient(t, ts.URL)
	if code := personal.do("POST", "/api/members/invitations", map[string]string{"email": "x@example.com", "role": "member"}, nil); code != 201 {
		t.Fatalf("personal invite: %d", code)
	}

	// Invite a viewer (new user) and an existing user as member.
	viewerEmail := "v" + uniq() + "@example.com"
	if code := owner.do("POST", "/api/members/invitations", map[string]string{"email": viewerEmail, "role": "viewer"}, nil); code != 201 {
		t.Fatalf("invite: %d", code)
	}
	if code := owner.do("POST", "/api/members/invitations", map[string]string{"email": viewerEmail, "role": "viewer"}, nil); code != 409 {
		t.Fatalf("duplicate invite: %d", code)
	}
	tok := mails.token(t, viewerEmail)
	var info map[string]any
	if code := newClient(t, ts.URL).do("GET", "/api/invitations/"+tok, nil, &info); code != 200 || info["role"] != "viewer" || info["user_exists"] != false {
		t.Fatalf("invitation info: %d %v", code, info)
	}
	viewer := newClient(t, ts.URL)
	if code := viewer.do("POST", "/api/invitations/accept", map[string]string{"token": tok, "username": "v" + uniq(), "password": "a-long-password"}, nil); code != 201 {
		t.Fatalf("accept: %d", code)
	}
	if code := newClient(t, ts.URL).do("POST", "/api/invitations/accept", map[string]string{"token": tok, "username": "v" + uniq(), "password": "a-long-password"}, nil); code != 404 {
		t.Fatalf("token reuse: %d", code)
	}

	// The viewer reads but cannot change anything.
	viewer.do("GET", "/api/me", nil, &me)
	if me["role"] != "viewer" || me["tenant"].(map[string]any)["id"] != tenant {
		t.Fatalf("viewer me: %v", me)
	}
	if code := viewer.do("GET", "/api/alerts", nil, nil); code != 200 {
		t.Fatalf("viewer read: %d", code)
	}
	rule := map[string]any{"name": "r", "kind": "metrics", "op": ">", "threshold": 1, "window_s": 300, "severity": "info", "config": map[string]string{"query": "up"}}
	for _, call := range [][2]string{{"POST", "/api/alerts"}, {"POST", "/api/tokens"}, {"PUT", "/api/privacy"}, {"POST", "/api/members/invitations"}} {
		if code := viewer.do(call[0], call[1], rule, nil); code != 403 {
			t.Errorf("viewer %s %s: %d", call[0], call[1], code)
		}
	}

	// Promote to member: alerts allowed, keys still not.
	var members struct {
		Members []store.Member
	}
	owner.do("GET", "/api/members", nil, &members)
	var viewerID string
	for _, m := range members.Members {
		if m.Email == viewerEmail {
			viewerID = m.UserID
		}
	}
	if code := owner.do("PUT", "/api/members/"+viewerID, map[string]string{"role": "member"}, nil); code != 204 {
		t.Fatalf("promote: %d", code)
	}
	srv.roles.forget(tenant, viewerID)
	if code := viewer.do("POST", "/api/alerts", rule, nil); code != 201 {
		t.Fatalf("member creates alerts: %d", code)
	}
	if code := viewer.do("POST", "/api/tokens", map[string]string{"environment": "production"}, nil); code != 403 {
		t.Fatalf("member creates keys: %d", code)
	}

	// The owner is immutable; an existing user joins with their own session.
	var ownerID string
	for _, m := range members.Members {
		if m.Role == "owner" {
			ownerID = m.UserID
		}
	}
	if code := owner.do("DELETE", "/api/members/"+ownerID, nil, nil); code != 400 {
		t.Fatalf("remove owner: %d", code)
	}
	other, _ := signupClient(t, ts.URL)
	var om map[string]any
	other.do("GET", "/api/me", nil, &om)
	otherEmail := om["user"].(map[string]any)["email"].(string)
	owner.do("POST", "/api/members/invitations", map[string]string{"email": otherEmail, "role": "member"}, nil)
	otok := mails.token(t, otherEmail)
	if code := viewer.do("POST", "/api/invitations/join", map[string]string{"token": otok}, nil); code != 400 {
		t.Fatalf("invitation for another e-mail must be refused: %d", code)
	}
	if code := other.do("POST", "/api/invitations/join", map[string]string{"token": otok}, nil); code != 200 {
		t.Fatalf("join: %d", code)
	}
	other.do("GET", "/api/me", nil, &om)
	if om["tenant"].(map[string]any)["id"] != tenant || len(om["accounts"].([]any)) != 2 {
		t.Fatalf("joined account: %v", om)
	}
	// Switch back to the personal account, and refuse foreign accounts.
	own := om["accounts"].([]any)[0].(map[string]any)["tenant_id"].(string)
	if code := other.do("POST", "/api/account/switch", map[string]string{"tenant": own}, nil); code != 200 {
		t.Fatalf("switch: %d", code)
	}
	if code := personal.do("POST", "/api/account/switch", map[string]string{"tenant": tenant}, nil); code != 404 {
		t.Fatalf("switch into a foreign account: %d", code)
	}

	// Removal cuts access right away (cache entry dropped on this replica).
	if code := owner.do("DELETE", "/api/members/"+viewerID, nil, nil); code != 204 {
		t.Fatalf("remove: %d", code)
	}
	if code := viewer.do("GET", "/api/alerts", nil, nil); code != 403 {
		t.Fatalf("removed member still reads: %d", code)
	}
	_ = st
}
