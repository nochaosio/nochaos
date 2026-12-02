package api

import (
	"net/http/httptest"
	"reflect"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/audit"
	"github.com/nochaosio/nochaos/apps/services/internal/notify"
	"github.com/nochaosio/nochaos/apps/services/internal/privacy"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

func TestAuditRoutesNeedAdmin(t *testing.T) {
	for _, p := range []string{"/api/audit", "/api/audit/export"} {
		if got := requiredRole("GET", p); got != store.RoleAdmin {
			t.Errorf("%s needs %s, want admin", p, got)
		}
	}
}

func TestAuditFilter(t *testing.T) {
	r := httptest.NewRequest("GET", "/api/audit?from=2026-11-01&to=2026-11-30&actor=ana&action=api_key&limit=500&cursor=abc", nil)
	f, err := auditFilter(r)
	if err != nil {
		t.Fatal(err)
	}
	if !f.From.Equal(time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)) || !f.To.Equal(time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)) {
		t.Errorf("dates: %v %v (to is the end of the day)", f.From, f.To)
	}
	if f.Limit != store.MaxAuditPage || f.Actor != "ana" || f.Action != "api_key" || f.Cursor != "abc" {
		t.Errorf("filter: %+v", f)
	}
	f, err = auditFilter(httptest.NewRequest("GET", "/api/audit?from=2026-11-01T10:00:00Z", nil))
	if err != nil || f.From.Hour() != 10 || f.Limit != 50 {
		t.Errorf("rfc3339 and default limit: %+v %v", f, err)
	}
	for _, q := range []string{"from=yesterday", "to=13/11/2026", "limit=0", "limit=x"} {
		if _, err := auditFilter(httptest.NewRequest("GET", "/api/audit?"+q, nil)); err == nil {
			t.Errorf("%s accepted", q)
		}
	}
}

func TestCSVCellNeutralizesFormulas(t *testing.T) {
	for in, want := range map[string]string{"=HYPERLINK(1)": "'=HYPERLINK(1)", "+1": "'+1", "-2": "'-2", "@x": "'@x", "plain": "plain", "": ""} {
		if got := csvCell(in); got != want {
			t.Errorf("csvCell(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestPolicyDiff(t *testing.T) {
	old := privacy.Policy{Salt: "secret-salt", DropKeys: []string{"a", "b"}, Rules: []privacy.Rule{
		{Name: "email", Detector: "email", Action: "mask", Enabled: true},
		{Name: "cpf", Detector: "cpf", Action: "mask", Enabled: true},
	}}
	cur := privacy.Policy{Salt: "secret-salt", DropKeys: []string{"b", "c"}, Rules: []privacy.Rule{
		{Name: "email", Detector: "email", Action: "hash", Enabled: true},
		{Name: "card", Detector: "credit_card", Action: "mask", Enabled: true},
	}}
	d := policyDiff(old, cur)
	want := map[string]any{"rules_added": []string{"card"}, "rules_changed": []string{"email"}, "rules_removed": []string{"cpf"},
		"drop_keys_added": []string{"c"}, "drop_keys_removed": []string{"a"}, "rules": 2, "drop_keys": 2}
	if !reflect.DeepEqual(d, want) {
		t.Fatalf("diff:\n got %v\nwant %v", d, want)
	}
	for _, v := range audit.Redact(d) {
		if v == "secret-salt" {
			t.Fatal("salt in the diff")
		}
	}
}

func TestDetailsCarryNoSecrets(t *testing.T) {
	c := notify.Channel{Kind: "slack", Name: "ops", MinSeverity: "warning", Enabled: true}
	d := channelDetails(c, true)
	if d["destination_changed"] != true || d["kind"] != "slack" {
		t.Errorf("channel details: %v", d)
	}
	for k := range d {
		if k == "url" || k == "webhook" {
			t.Errorf("channel details keep %s", k)
		}
	}
}
