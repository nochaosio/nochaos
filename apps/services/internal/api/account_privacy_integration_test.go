//go:build integration

package api

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/privacy"
)

func TestPrivacyPolicyLifecycle(t *testing.T) {
	_, ts, _, rdb := setupIntegration(t)
	ctx := context.Background()
	alice, aliceTenant := signupClient(t, ts.URL)
	bob, bobTenant := signupClient(t, ts.URL)

	var p privacy.Policy
	if code := alice.do("GET", "/api/privacy", nil, &p); code != 200 || len(p.Rules) != len(privacy.Defaults()) || p.Salt != "" {
		t.Fatalf("defaults: %d %+v", code, p)
	}
	for i := range p.Rules {
		p.Rules[i].Enabled = p.Rules[i].Name == "email"
	}
	p.DropKeys = []string{"http.request.header.cookie"}
	p.Salt = "attacker-chosen"
	var saved privacy.Policy
	if code := alice.do("PUT", "/api/privacy", p, &saved); code != 200 || saved.Salt != "" {
		t.Fatalf("put: %d salt=%q", code, saved.Salt)
	}
	p.Salt = ""

	// Mirrored to Redis for tenant-router, with a platform-generated salt.
	raw, err := rdb.Get(ctx, keys.TenantPrivacy(aliceTenant)).Bytes()
	if err != nil {
		t.Fatal("policy not mirrored:", err)
	}
	var mirrored privacy.Policy
	_ = json.Unmarshal(raw, &mirrored)
	if len(mirrored.Salt) != 64 || mirrored.Salt == "attacker-chosen" || mirrored.DropKeys[0] != "http.request.header.cookie" {
		t.Fatalf("mirror: %+v", mirrored)
	}
	if n, _ := rdb.Exists(ctx, keys.TenantPrivacy(bobTenant)).Result(); n != 0 {
		t.Fatal("bob has no policy")
	}
	var bobView privacy.Policy
	if bob.do("GET", "/api/privacy", nil, &bobView); len(bobView.DropKeys) != 0 {
		t.Fatal("bob sees alice's policy")
	}

	// Invalid policies are rejected.
	bad := map[string]any{"rules": []map[string]any{{"name": "x1", "detector": "custom", "pattern": "(", "action": "mask", "enabled": true}}}
	if code := alice.do("PUT", "/api/privacy", bad, nil); code != 400 {
		t.Fatalf("bad regex: %d", code)
	}

	// Test endpoint masks a sample with an unsaved policy.
	var res struct {
		Text    string
		Changed bool
	}
	if code := alice.do("POST", "/api/privacy/test", map[string]any{"policy": p, "text": "mail ana@empresa.com"}, &res); code != 200 || res.Text != "mail [REDACTED:email]" || !res.Changed {
		t.Fatalf("test: %d %+v", code, res)
	}
	if code := alice.do("POST", "/api/privacy/test", map[string]any{"policy": p, "text": strings.Repeat("a", maxTestText+1)}, nil); code != 400 {
		t.Fatalf("oversized test text: %d", code)
	}

	// Disabling everything removes the mirror (the router then skips decoding).
	for i := range p.Rules {
		p.Rules[i].Enabled = false
	}
	p.DropKeys = nil
	alice.do("PUT", "/api/privacy", p, nil)
	if n, _ := rdb.Exists(ctx, keys.TenantPrivacy(aliceTenant)).Result(); n != 0 {
		t.Fatal("empty policy must not be mirrored")
	}

	// Erasure: short values are refused; with no events database here the
	// request is recorded as failed, without storing the value.
	if code := alice.do("POST", "/api/privacy/erase", map[string]string{"value": "ana"}, nil); code != 400 {
		t.Fatalf("short value: %d", code)
	}
	if code := alice.do("POST", "/api/privacy/erase", map[string]string{"value": "ana@empresa.com"}, nil); code != 502 {
		t.Fatalf("erase without backend: %d", code)
	}
	var list []erasure
	if alice.do("GET", "/api/privacy/erasures", nil, &list); len(list) != 1 || list[0].Status != "failed" {
		t.Fatalf("erasures: %+v", list)
	}
	if bob.do("GET", "/api/privacy/erasures", nil, &list); len(list) != 0 {
		t.Fatal("bob sees alice's erasures")
	}
}
