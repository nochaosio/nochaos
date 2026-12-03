//go:build integration

package api

import "testing"

// A member revokes only the configuration keys they created: an admin's CI
// key is not theirs to break. The admin revokes any of them.
func TestConfigKeyRevokeIsLimitedToTheCreator(t *testing.T) {
	srv, ts, _, _ := setupIntegration(t)
	mails := &captureMailer{msgs: map[string]string{}}
	srv.mailer = mails
	owner, _, _ := companySignup(t, ts.URL)

	email := "m" + uniq() + "@example.com"
	if code := owner.do("POST", "/api/members/invitations", map[string]string{"email": email, "role": "member"}, nil); code != 201 {
		t.Fatalf("invite: %d", code)
	}
	member := newClient(t, ts.URL)
	if code := member.do("POST", "/api/invitations/accept", map[string]string{"token": mails.token(t, email), "username": "m" + uniq(), "password": "a-long-password"}, nil); code != 201 {
		t.Fatalf("accept: %d", code)
	}

	type created struct {
		Token struct{ ID string } `json:"token"`
	}
	var ci, mine created
	if code := owner.do("POST", "/api/config/keys", map[string]any{"name": "github actions", "write": true}, &ci); code != 201 || ci.Token.ID == "" {
		t.Fatalf("owner key: %d %+v", code, ci)
	}
	if code := member.do("POST", "/api/config/keys", map[string]any{"name": "laptop"}, &mine); code != 201 || mine.Token.ID == "" {
		t.Fatalf("member key: %d %+v", code, mine)
	}
	if code := member.do("DELETE", "/api/config/keys/"+ci.Token.ID, nil, nil); code != 404 {
		t.Fatalf("member revoked the owner's key: %d, want 404", code)
	}
	if code := member.do("DELETE", "/api/config/keys/"+mine.Token.ID, nil, nil); code != 204 {
		t.Fatalf("member revokes own key: %d", code)
	}
	var again created
	if code := member.do("POST", "/api/config/keys", map[string]any{"name": "laptop 2"}, &again); code != 201 {
		t.Fatalf("member key 2: %d", code)
	}
	if code := owner.do("DELETE", "/api/config/keys/"+again.Token.ID, nil, nil); code != 204 {
		t.Fatalf("owner revokes a member's key: %d", code)
	}
	if code := owner.do("DELETE", "/api/config/keys/"+ci.Token.ID, nil, nil); code != 204 {
		t.Fatalf("owner revokes own key: %d", code)
	}
}
