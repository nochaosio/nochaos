//go:build integration

package api

import (
	"context"
	"net/http"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/notify"
	"github.com/nochaosio/nochaos/apps/services/internal/totp"
)

var resetInBody = regexp.MustCompile(`/reset\?token=([0-9a-f]+)`)

type mfaEnrolOut struct {
	Secret     string `json:"secret"`
	OtpauthURI string `json:"otpauth_uri"`
	QRSVG      string `json:"qr_svg"`
}

type mfaLoginOut struct {
	MFARequired       bool   `json:"mfa_required"`
	MFAToken          string `json:"mfa_token"`
	Tenant            string `json:"tenant"`
	RecoveryCodesLeft *int   `json:"recovery_codes_left"`
}

func setupMFA(t *testing.T) (*Server, string, *captureMailer) {
	t.Helper()
	srv, ts, _, _ := setupIntegration(t)
	c, err := notify.NewCipher(strings.Repeat("5a", 32))
	if err != nil {
		t.Fatal(err)
	}
	srv.cfg.NotifyCipher = c
	mails := &captureMailer{msgs: map[string]string{}}
	srv.mailer = mails
	return srv, ts.URL, mails
}

// codeAt is the code of secret k steps from now.
func codeAt(t *testing.T, secret string, k int64) string {
	t.Helper()
	key, err := totp.DecodeSecret(secret)
	if err != nil {
		t.Fatal(err)
	}
	return totp.Code(key, totp.Step(time.Now())+k)
}

// enrolUser turns the second factor on for the signed-in client and returns
// the secret and the recovery codes.
func enrolUser(t *testing.T, c *client, pw string) (string, []string) {
	t.Helper()
	var en mfaEnrolOut
	if code := c.do("POST", "/api/auth/mfa/enrol", map[string]string{"password": pw}, &en); code != 200 {
		t.Fatalf("enrol: %d", code)
	}
	var conf struct {
		RecoveryCodes []string `json:"recovery_codes"`
	}
	if code := c.do("POST", "/api/auth/mfa/confirm", map[string]string{"code": codeAt(t, en.Secret, 0)}, &conf); code != 200 || len(conf.RecoveryCodes) != totp.RecoveryCodes {
		t.Fatalf("confirm: %d %v", code, conf)
	}
	return en.Secret, conf.RecoveryCodes
}

func passwordStep(t *testing.T, base, login, pw string) (*client, mfaLoginOut) {
	t.Helper()
	c := newClient(t, base)
	var out mfaLoginOut
	if code := c.do("POST", "/api/auth/login", map[string]string{"login": login, "password": pw}, &out); code != 200 {
		t.Fatalf("login: %d", code)
	}
	return c, out
}

func TestMFAEnrolLoginRecoveryAndLockout(t *testing.T) {
	srv, base, mails := setupMFA(t)
	ctx := context.Background()
	c, _ := signupClient(t, base)
	var me struct {
		User struct{ Username, Email string }
		MFA  map[string]bool `json:"mfa"`
	}
	c.do("GET", "/api/me", nil, &me)
	user, pw := me.User.Username, "a-long-password"
	if me.MFA["enabled"] || me.MFA["enrolment_required"] {
		t.Fatalf("new user: %v", me.MFA)
	}

	// Enrolment: the password is required, the secret is sealed at rest,
	// and nothing changes until a valid code confirms it.
	if code := c.do("POST", "/api/auth/mfa/enrol", map[string]string{"password": "wrong-password"}, nil); code != 401 {
		t.Fatalf("enrol with a wrong password: %d", code)
	}
	var en mfaEnrolOut
	if code := c.do("POST", "/api/auth/mfa/enrol", map[string]string{"password": pw}, &en); code != 200 {
		t.Fatalf("enrol: %d", code)
	}
	if len(en.Secret) != 32 || !strings.HasPrefix(en.OtpauthURI, "otpauth://totp/nochaos:") || !strings.Contains(en.OtpauthURI, "secret="+en.Secret) || !strings.HasPrefix(en.QRSVG, "<svg") {
		t.Fatalf("enrol answer: %+v", en)
	}
	var sealed []byte
	var uid string
	if err := srv.store.DB.QueryRow(ctx, `SELECT m.secret_sealed, m.user_id::text FROM user_mfa m JOIN users u ON u.id=m.user_id WHERE u.username=$1`, user).Scan(&sealed, &uid); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(sealed), en.Secret) {
		t.Fatal("TOTP secret stored in clear")
	}
	if _, out := passwordStep(t, base, user, pw); out.MFARequired {
		t.Fatal("a pending enrolment must not change the sign-in")
	}
	if code := c.do("POST", "/api/auth/mfa/confirm", map[string]string{"code": codeAt(t, en.Secret, -5)}, nil); code != 400 {
		t.Fatalf("confirm with a stale code: %d", code)
	}
	var conf struct {
		RecoveryCodes []string `json:"recovery_codes"`
	}
	if code := c.do("POST", "/api/auth/mfa/confirm", map[string]string{"code": codeAt(t, en.Secret, 0)}, &conf); code != 200 || len(conf.RecoveryCodes) != 10 {
		t.Fatalf("confirm: %d %v", code, conf)
	}
	codes := conf.RecoveryCodes
	var hashes int
	srv.store.DB.QueryRow(ctx, `SELECT count(*) FROM user_recovery_codes WHERE user_id=$1 AND hash <> ALL($2)`, uid, codes).Scan(&hashes)
	if hashes != 10 {
		t.Fatalf("recovery codes must be stored hashed: %d", hashes)
	}
	var st map[string]any
	if code := c.do("GET", "/api/auth/mfa", nil, &st); code != 200 || st["enabled"] != true || st["recovery_codes_left"] != float64(10) {
		t.Fatalf("status: %d %v", code, st)
	}
	// The enrolling session keeps working.
	if code := c.do("GET", "/api/tokens", nil, nil); code != 200 {
		t.Fatalf("session after enrolment: %d", code)
	}

	// Sign-in: the password opens only the second step, no session.
	c2, out := passwordStep(t, base, user, pw)
	if !out.MFARequired || len(out.MFAToken) != 64 || out.Tenant != "" {
		t.Fatalf("login with 2FA on: %+v", out)
	}
	if code := c2.do("GET", "/api/me", nil, nil); code != 401 {
		t.Fatalf("session before the code: %d", code)
	}
	// The code of the step used to confirm is a replay.
	if code := c2.do("POST", "/api/auth/login/mfa", map[string]string{"mfa_token": out.MFAToken, "code": codeAt(t, en.Secret, 0)}, nil); code != 401 {
		t.Fatalf("replayed code: %d", code)
	}
	if code := c2.do("POST", "/api/auth/login/mfa", map[string]string{"mfa_token": out.MFAToken, "code": codeAt(t, en.Secret, 1)}, &out); code != 200 || out.Tenant == "" {
		t.Fatalf("login with the next code: %d %+v", code, out)
	}
	if code := c2.do("GET", "/api/me", nil, &me); code != 200 || !me.MFA["enabled"] {
		t.Fatalf("session after the code: %d %v", code, me.MFA)
	}
	// A sign-in with a second factor is audited like a password-only one.
	var audited struct {
		Events []struct {
			Action  string         `json:"action"`
			Details map[string]any `json:"details"`
		} `json:"events"`
	}
	found := false
	for i := 0; i < 20 && !found; i++ {
		if code := c2.do("GET", "/api/audit?action=auth.login", nil, &audited); code != 200 {
			t.Fatalf("audit list: %d", code)
		}
		for _, e := range audited.Events {
			if e.Action == "auth.login" && e.Details["mfa"] == "totp" {
				found = true
			}
		}
		if !found {
			time.Sleep(100 * time.Millisecond)
		}
	}
	if !found {
		t.Fatalf("no auth.login with mfa=totp in the audit log: %+v", audited.Events)
	}
	// The token is single use.
	c2b := newClient(t, base)
	if code := c2b.do("POST", "/api/auth/login/mfa", map[string]string{"mfa_token": out.MFAToken, "code": codeAt(t, en.Secret, 1)}, nil); code != 401 {
		t.Fatalf("token reused: %d", code)
	}

	// Recovery codes work once, in any case and with spaces.
	c3, out := passwordStep(t, base, user, pw)
	if code := c3.do("POST", "/api/auth/login/mfa", map[string]string{"mfa_token": out.MFAToken, "recovery_code": strings.ToUpper(strings.ReplaceAll(codes[0], "-", " "))}, &out); code != 200 || out.RecoveryCodesLeft == nil || *out.RecoveryCodesLeft != 9 {
		t.Fatalf("recovery code: %d %+v", code, out)
	}
	c4, out := passwordStep(t, base, user, pw)
	if code := c4.do("POST", "/api/auth/login/mfa", map[string]string{"mfa_token": out.MFAToken, "recovery_code": codes[0]}, nil); code != 401 {
		t.Fatalf("recovery code reused: %d", code)
	}

	// Password reset does not bypass the second factor.
	if code := newClient(t, base).do("POST", "/api/auth/forgot", map[string]string{"email": me.User.Email}, nil); code != 204 {
		t.Fatalf("forgot: %d", code)
	}
	reset := ""
	for i := 0; i < 100 && reset == ""; i++ {
		mails.mu.Lock()
		if body := mails.msgs[me.User.Email]; strings.Contains(body, "/reset?token=") {
			reset = resetInBody.FindStringSubmatch(body)[1]
		}
		mails.mu.Unlock()
		time.Sleep(10 * time.Millisecond)
	}
	pw = "another-long-password"
	if code := newClient(t, base).do("POST", "/api/auth/reset", map[string]string{"token": reset, "password": pw}, nil); code != 204 {
		t.Fatalf("reset: %d", code)
	}
	if _, out := passwordStep(t, base, user, pw); !out.MFARequired {
		t.Fatal("password reset bypassed the second factor")
	}

	// Lockout: 10 wrong codes lock the second factor like wrong passwords;
	// the right code is then refused too.
	c5, out := passwordStep(t, base, user, pw)
	wrong := codeAt(t, en.Secret, -7)
	for i := 0; i < maxMFAFail; i++ {
		if code := c5.do("POST", "/api/auth/login/mfa", map[string]string{"mfa_token": out.MFAToken, "code": wrong}, nil); code != 401 {
			t.Fatalf("wrong code %d: %d", i+1, code)
		}
	}
	c6, out := passwordStep(t, base, user, pw)
	if code := c6.do("POST", "/api/auth/login/mfa", map[string]string{"mfa_token": out.MFAToken, "recovery_code": codes[1]}, nil); code != 429 {
		t.Fatalf("after %d wrong codes: %d, want 429", maxMFAFail, code)
	}
	srv.rdb.Del(ctx, mfaFailKey(uid)) // the 15 minutes pass

	// The reset ended every session: sign in again (twice) with recovery codes.
	if code := c2.do("GET", "/api/me", nil, nil); code != 401 {
		t.Fatalf("session after a password reset: %d", code)
	}
	c2, out = passwordStep(t, base, user, pw)
	if code := c2.do("POST", "/api/auth/login/mfa", map[string]string{"mfa_token": out.MFAToken, "recovery_code": codes[3]}, nil); code != 200 {
		t.Fatalf("login after the lock ended: %d", code)
	}
	c3, out = passwordStep(t, base, user, pw)
	if code := c3.do("POST", "/api/auth/login/mfa", map[string]string{"mfa_token": out.MFAToken, "recovery_code": codes[4]}, nil); code != 200 {
		t.Fatalf("second session: %d", code)
	}

	// Turning it off needs the password and a code.
	if code := c2.do("POST", "/api/auth/mfa/disable", map[string]string{"password": pw}, nil); code != 400 {
		t.Fatalf("disable without a code: %d", code)
	}
	if code := c2.do("POST", "/api/auth/mfa/disable", map[string]string{"password": pw, "code": wrong}, nil); code != 401 {
		t.Fatalf("disable with a wrong code: %d", code)
	}
	if code := c2.do("POST", "/api/auth/mfa/disable", map[string]string{"password": "wrong-password", "recovery_code": codes[2]}, nil); code != 401 {
		t.Fatalf("disable with a wrong password: %d", code)
	}
	if code := c2.do("POST", "/api/auth/mfa/disable", map[string]string{"password": pw, "recovery_code": codes[2]}, nil); code != 204 {
		t.Fatalf("disable: %d", code)
	}
	if code := c2.do("GET", "/api/me", nil, nil); code != 200 {
		t.Fatalf("the disabling session must stay: %d", code)
	}
	if code := c3.do("GET", "/api/me", nil, nil); code != 401 {
		t.Fatalf("other sessions must end when 2FA is turned off: %d", code)
	}
	var n int
	srv.store.DB.QueryRow(ctx, `SELECT count(*) FROM user_recovery_codes WHERE user_id=$1`, uid).Scan(&n)
	if n != 0 {
		t.Fatalf("recovery codes left after disable: %d", n)
	}
	if _, out := passwordStep(t, base, user, pw); out.MFARequired || out.Tenant == "" {
		t.Fatalf("login after disable: %+v", out)
	}
}

func TestMFARequiredByOwner(t *testing.T) {
	_, base, mails := setupMFA(t)
	owner, _, ownerName := companySignup(t, base)

	if code := owner.do("PUT", "/api/account/security", map[string]bool{"require_mfa": true}, nil); code != 409 {
		t.Fatalf("requiring 2FA without having it: %d", code)
	}
	enrolUser(t, owner, "a-long-password")
	var sec struct {
		RequireMFA        bool     `json:"require_mfa"`
		MembersWithoutMFA []string `json:"members_without_mfa"`
	}
	if code := owner.do("PUT", "/api/account/security", map[string]bool{"require_mfa": true}, &sec); code != 200 || !sec.RequireMFA || len(sec.MembersWithoutMFA) != 0 {
		t.Fatalf("require: %d %+v", code, sec)
	}

	// A new member joins and is sent to enrol before anything else.
	email := "m" + uniq() + "@example.com"
	if code := owner.do("POST", "/api/members/invitations", map[string]string{"email": email, "role": "admin"}, nil); code != 201 {
		t.Fatalf("invite: %d", code)
	}
	member := newClient(t, base)
	username := "m" + uniq()
	if code := member.do("POST", "/api/invitations/accept", map[string]string{"token": mails.token(t, email), "username": username, "password": "member-password"}, nil); code != 201 {
		t.Fatalf("accept: %d", code)
	}
	var blocked map[string]any
	if code := member.do("GET", "/api/tokens", nil, &blocked); code != http.StatusForbidden || blocked["mfa_enrolment_required"] != true {
		t.Fatalf("member without 2FA: %d %v", code, blocked)
	}
	if code := member.do("PUT", "/api/account/security", map[string]bool{"require_mfa": false}, nil); code != http.StatusForbidden {
		t.Fatalf("an admin turning the policy off: %d", code)
	}
	var me struct {
		MFA map[string]bool `json:"mfa"`
	}
	if code := member.do("GET", "/api/me", nil, &me); code != 200 || !me.MFA["enrolment_required"] {
		t.Fatalf("me of a member to enrol: %d %v", code, me.MFA)
	}
	owner.do("GET", "/api/account/security", nil, &sec)
	if len(sec.MembersWithoutMFA) != 1 || sec.MembersWithoutMFA[0] != username {
		t.Fatalf("members without 2FA: %v (owner %s)", sec.MembersWithoutMFA, ownerName)
	}
	secret, codes := enrolUser(t, member, "member-password")
	if code := member.do("GET", "/api/tokens", nil, nil); code != 200 {
		t.Fatalf("member after enrolment: %d", code)
	}
	// While an account requires it, the member cannot turn it off.
	if code := member.do("POST", "/api/auth/mfa/disable", map[string]string{"password": "member-password", "recovery_code": codes[0]}, nil); code != 409 {
		t.Fatalf("disable while required: %d", code)
	}
	// New recovery codes need the password and a code; the old ones stop.
	var re struct {
		RecoveryCodes []string `json:"recovery_codes"`
	}
	if code := member.do("POST", "/api/auth/mfa/recovery-codes", map[string]string{"password": "member-password", "code": codeAt(t, secret, 1)}, &re); code != 200 || len(re.RecoveryCodes) != 10 {
		t.Fatalf("new recovery codes: %d", code)
	}
	c, out := passwordStep(t, base, username, "member-password")
	if code := c.do("POST", "/api/auth/login/mfa", map[string]string{"mfa_token": out.MFAToken, "recovery_code": codes[1]}, nil); code != 401 {
		t.Fatalf("old recovery code after renewal: %d", code)
	}
	if code := c.do("POST", "/api/auth/login/mfa", map[string]string{"mfa_token": out.MFAToken, "recovery_code": re.RecoveryCodes[0]}, nil); code != 200 {
		t.Fatalf("new recovery code: %d", code)
	}
	if code := c.do("GET", "/api/tokens", nil, nil); code != 200 {
		t.Fatalf("session opened with a recovery code: %d", code)
	}

	// Turning the policy off frees the members again.
	if code := owner.do("PUT", "/api/account/security", map[string]bool{"require_mfa": false}, nil); code != 200 {
		t.Fatalf("policy off: %d", code)
	}
}
