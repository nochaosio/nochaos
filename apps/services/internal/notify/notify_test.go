package notify

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const testKey = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"

func TestValidateURL(t *testing.T) {
	for _, tc := range []struct {
		kind Kind
		url  string
		ok   bool
	}{
		{Slack, "https://hooks.slack.com/services/T000/B000/XXXXXXXX", true},
		{Slack, " https://hooks.slack.com/services/T000/B000/XXXXXXXX ", true},
		{Slack, "http://hooks.slack.com/services/T000/B000/XXXXXXXX", false},
		{Slack, "https://hooks.slack.com.evil.io/services/T000/B000/XXXX", false},
		{Slack, "https://hooks.slack.com/services/T000/B000/XXXX?x=1", false},
		{Slack, "https://user:pw@hooks.slack.com/services/T000/B000/XXXX", false},
		{Slack, "https://hooks.slack.com:8443/services/T000/B000/XXXX", false},
		{Slack, "https://169.254.169.254/latest/meta-data", false},
		{Slack, "https://discord.com/api/webhooks/123/abc", false},
		{Discord, "https://discord.com/api/webhooks/123456789/abc-DEF_123", true},
		{Discord, "https://discordapp.com/api/webhooks/123456789/abc", true},
		{Discord, "https://discord.com/api/webhooks/123456789/abc/../../x", false},
		{Discord, "https://evil.com/api/webhooks/123/abc", false},
		{"teams", "https://hooks.slack.com/services/T000/B000/XXXX", false},
	} {
		_, err := ValidateURL(tc.kind, tc.url)
		if (err == nil) != tc.ok {
			t.Errorf("%s %q: err %v, want ok=%v", tc.kind, tc.url, err, tc.ok)
		}
	}
}

func TestHintHidesTheToken(t *testing.T) {
	h := Hint("https://hooks.slack.com/services/T000/B000/SECRETabcd")
	if h != "hooks.slack.com/…abcd" || strings.Contains(h, "SECRET") {
		t.Fatal(h)
	}
}

func TestCipher(t *testing.T) {
	c, err := NewCipher(testKey)
	if err != nil {
		t.Fatal(err)
	}
	sealed, err := c.Seal("t1", Slack, "https://hooks.slack.com/services/a/b/c")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(sealed), "hooks.slack.com") {
		t.Fatal("URL in clear text")
	}
	if got, err := c.Open("t1", Slack, sealed); err != nil || got != "https://hooks.slack.com/services/a/b/c" {
		t.Fatal(got, err)
	}
	if _, err := c.Open("t2", Slack, sealed); err == nil {
		t.Fatal("opened with another tenant")
	}
	if _, err := c.Open("t1", Discord, sealed); err == nil {
		t.Fatal("opened with another kind")
	}
	var none *Cipher
	if _, err := none.Seal("t1", Slack, "x"); !errors.Is(err, ErrNoKey) {
		t.Fatal(err)
	}
	if c, err := NewCipher(""); c != nil || err != nil {
		t.Fatal("empty key must disable, not fail")
	}
	if _, err := NewCipher("abcd"); err == nil {
		t.Fatal("short key accepted")
	}
}

func event() Event {
	v := 0.12
	return Event{Transition: "firing", RuleID: "r1", RuleName: "Checkout <errors> & @everyone", Severity: "critical",
		Environment: "prod", Op: ">", Threshold: 0.05, WindowS: 300, Value: &v, At: time.Unix(1700000000, 0), Link: "https://nochaos.io/alerts/r1"}
}

func TestSlackBody(t *testing.T) {
	b, err := Body(Slack, event())
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		Text        string `json:"text"`
		Attachments []struct {
			Color  string `json:"color"`
			Text   string `json:"text"`
			Fields []struct {
				Title, Value string
			} `json:"fields"`
		} `json:"attachments"`
	}
	if err := json.Unmarshal(b, &got); err != nil || len(got.Attachments) != 1 {
		t.Fatalf("%s: %v", b, err)
	}
	a := got.Attachments[0]
	if got.Text != "Firing: Checkout &lt;errors&gt; &amp; @everyone" {
		t.Errorf("fallback text %q", got.Text)
	}
	if a.Text != "*<https://nochaos.io/alerts/r1|Firing: Checkout &lt;errors&gt; &amp; @everyone>*\nValue 0.12, threshold &gt; 0.05, window 5m." {
		t.Errorf("text %q", a.Text)
	}
	if a.Color != "#e01e5a" || len(a.Fields) != 2 || a.Fields[1].Value != "prod" {
		t.Errorf("%+v", a)
	}
}

func TestDiscordBody(t *testing.T) {
	e := event()
	e.Transition = "resolved"
	b, err := Body(Discord, e)
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		Embeds []struct {
			Title string `json:"title"`
			URL   string `json:"url"`
			Color int    `json:"color"`
		} `json:"embeds"`
		AllowedMentions struct {
			Parse []string `json:"parse"`
		} `json:"allowed_mentions"`
	}
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Embeds) != 1 || got.Embeds[0].Title != "Resolved: Checkout <errors> & @everyone" || got.Embeds[0].Color != 0x2eb67d || got.Embeds[0].URL == "" {
		t.Fatalf("%s", b)
	}
	if got.AllowedMentions.Parse == nil || len(got.AllowedMentions.Parse) != 0 {
		t.Fatalf("mentions must be disabled: %s", b)
	}
}

func TestSendOutcomes(t *testing.T) {
	status, retryAfter := 204, ""
	var body []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body = make([]byte, r.ContentLength)
		_, _ = r.Body.Read(body)
		if retryAfter != "" {
			w.Header().Set("Retry-After", retryAfter)
		}
		if status == 302 {
			w.Header().Set("Location", "http://169.254.169.254/")
		}
		w.WriteHeader(status)
	}))
	defer srv.Close()
	ctx := context.Background()
	if err := Send(ctx, Discord, srv.URL, event()); err != nil || !strings.Contains(string(body), "embeds") {
		t.Fatal(err, string(body))
	}
	var se *SendError
	status = 500
	if err := Send(ctx, Discord, srv.URL, event()); !errors.As(err, &se) || se.Permanent {
		t.Fatal("5xx must be retried", err)
	}
	status, retryAfter = 429, "30"
	if err := Send(ctx, Discord, srv.URL, event()); !errors.As(err, &se) || se.Permanent || se.RetryAfter != 30*time.Second {
		t.Fatal("429 must be retried after Retry-After", err)
	}
	status, retryAfter = 404, ""
	if err := Send(ctx, Slack, srv.URL, event()); !errors.As(err, &se) || !se.Permanent {
		t.Fatal("404 (webhook deleted) is permanent", err)
	}
	status = 302
	if err := Send(ctx, Slack, srv.URL, event()); !errors.As(err, &se) || !se.Permanent {
		t.Fatal("a redirect is not followed", err)
	}
}

// A failed send must not store the webhook URL: it is the secret, and
// last_error is readable by every member.
func TestSendErrorHidesTheURL(t *testing.T) {
	secret := "https://hooks.slack.com/services/T000/B000/s3cr3tt0ken"
	old := Client
	Client = &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		return nil, errors.New("dial tcp: connection refused")
	})}
	defer func() { Client = old }()
	err := Send(context.Background(), Slack, secret, Event{Transition: "test", RuleName: "x"})
	if err == nil {
		t.Fatal("want an error")
	}
	if strings.Contains(err.Error(), "s3cr3tt0ken") || strings.Contains(err.Error(), "hooks.slack.com") {
		t.Fatalf("error leaks the URL: %q", err)
	}
	if !strings.Contains(err.Error(), "connection refused") {
		t.Fatalf("error lost its cause: %q", err)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
