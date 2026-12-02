package notify

import (
	"context"
	"encoding/json"
	"net/netip"
	"strings"
	"testing"
	"time"
)

func TestValidateWebhook(t *testing.T) {
	ok := []string{
		"https://events.pagerduty.com/integration/abc/enqueue",
		"https://n8n.example.com/webhook/alerts?token=s3cr3t",
		"https://example.com:8443/hook",
		"https://8.8.8.8/hook",
	}
	for _, u := range ok {
		if _, err := ValidateURL(Webhook, u); err != nil {
			t.Errorf("%s: %v", u, err)
		}
	}
	bad := []string{
		"http://example.com/hook",          // not https
		"https://user:pw@example.com/hook", // credentials
		"https://example.com/hook#x",       // fragment
		"https://localhost/hook",           // loopback name
		"https://api.oop-platform.svc/x",   // cluster service
		"https://kubernetes.default.svc.cluster.local/x",
		"https://metadata.google.internal/x",
		"https://intranet/x", // single label
		"https://127.0.0.1/x", "https://10.0.0.5/x", "https://192.168.1.1/x", "https://169.254.169.254/latest",
		"https://100.64.1.1/x", "https://[::1]/x", "https://[fd00::1]/x", "https://0.0.0.0/x",
		"ftp://example.com/x", "not a url",
	}
	for _, u := range bad {
		if _, err := ValidateURL(Webhook, u); err == nil {
			t.Errorf("%s: accepted", u)
		}
	}
}

func TestPublicAddr(t *testing.T) {
	for s, want := range map[string]bool{"1.1.1.1": true, "2606:4700::1111": true, "10.1.2.3": false, "172.16.0.1": false,
		"::ffff:10.0.0.1": false, "169.254.169.254": false, "fe80::1": false, "100.100.100.100": false, "224.0.0.1": false} {
		if got := PublicAddr(netip.MustParseAddr(s)); got != want {
			t.Errorf("%s: %v, want %v", s, got, want)
		}
	}
}

func TestWebhookBody(t *testing.T) {
	v := 0.25
	b, err := Body(Webhook, Event{Transition: "firing", RuleID: "r1", RuleName: "checkout errors", RuleKind: "apm", Severity: "critical", Op: ">", Threshold: 0.05, WindowS: 300, Value: &v, At: time.Unix(1700000000, 0).UTC(), Link: "https://nochaos.io/alerts/r1"})
	if err != nil {
		t.Fatal(err)
	}
	var got WebhookBody
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatal(err)
	}
	if got.Version != 1 || got.Source != "nochaos" || got.Title != "Firing: checkout errors" || got.Event.RuleID != "r1" || *got.Event.Value != 0.25 || got.Event.Link == "" {
		t.Fatalf("body: %s", b)
	}
	if !strings.Contains(got.Text, "threshold > 0.05, window 5m") {
		t.Fatalf("text: %q", got.Text)
	}
}

// The dialer refuses a host that resolves to loopback even when the URL passed validation.
func TestPublicDialRefusesLoopback(t *testing.T) {
	_, err := publicDial(context.Background(), "tcp", "localhost:443")
	if err == nil || !strings.Contains(err.Error(), "non-public") {
		t.Fatalf("err = %v", err)
	}
}

func TestHintNeverShowsTheQuery(t *testing.T) {
	for raw, want := range map[string]string{
		"https://hooks.slack.com/services/T000/B000/XXXXabcd": "hooks.slack.com/…abcd",
		"https://httpbin.org/post?token=supersecretredo":      "httpbin.org/…post",
		"https://example.com/?token=s3cr3t":                   "example.com/…",
	} {
		if got := Hint(raw); got != want || strings.Contains(got, "redo") {
			t.Errorf("%s: %q, want %q", raw, got, want)
		}
	}
}

func TestPublicAddrBlocksBenchmarkAndNAT64(t *testing.T) {
	for _, s := range []string{"198.18.0.1", "198.19.255.255", "64:ff9b::a00:1", "64:ff9b::7f00:1"} {
		if PublicAddr(netip.MustParseAddr(s)) {
			t.Errorf("%s must not count as public", s)
		}
	}
	if !PublicAddr(netip.MustParseAddr("198.20.0.1")) {
		t.Error("198.20.0.1 is public")
	}
}
