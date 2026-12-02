package notify

import (
	"context"
	"errors"
	"net/textproto"
	"strings"
	"testing"
	"time"
)

type fakeMailer struct {
	to, subject, body string
	err               error
}

func (f *fakeMailer) Send(to, subject, body string) error {
	f.to, f.subject, f.body = to, subject, body
	return f.err
}

func TestValidateEmail(t *testing.T) {
	for _, ok := range []string{"oncall@example.com", " ops+alerts@sub.example.com.br "} {
		if _, err := ValidateURL(Email, ok); err != nil {
			t.Errorf("%q: %v", ok, err)
		}
	}
	for _, bad := range []string{"", "oncall", "a@b", "Ops <ops@example.com>", "a@x.io, b@y.io", "a@x.io\r\nBcc: z@z.io", strings.Repeat("a", 250) + "@x.io"} {
		if _, err := ValidateURL(Email, bad); err == nil {
			t.Errorf("%q accepted", bad)
		}
	}
	if got := Hint("oncall@example.com"); got != "o…@example.com" {
		t.Errorf("hint %q", got)
	}
}

func TestSendEmail(t *testing.T) {
	defer SetMailer(nil)
	v := 0.25
	e := Event{Transition: "firing", RuleName: "checkout errors", RuleKind: "apm", Severity: "critical", Environment: "production", Op: ">", Threshold: 0.05, WindowS: 300, Value: &v, At: time.Date(2026, 11, 9, 3, 0, 0, 0, time.UTC), Link: "https://nochaos.io/alerts/r1"}

	SetMailer(nil)
	var se *SendError
	if err := Send(context.Background(), Email, "oncall@example.com", e); !errors.As(err, &se) || !se.Permanent {
		t.Fatalf("no mailer must be a permanent error: %v", err)
	}

	f := &fakeMailer{}
	SetMailer(f)
	if err := Send(context.Background(), Email, "oncall@example.com", e); err != nil {
		t.Fatal(err)
	}
	if f.to != "oncall@example.com" || f.subject != "[nochaos] Firing: checkout errors" {
		t.Fatalf("to %q subject %q", f.to, f.subject)
	}
	for _, want := range []string{"threshold > 0.05, window 5m", "Severity: critical", "Environment: production", "Open it: https://nochaos.io/alerts/r1", "Settings, Notifications"} {
		if !strings.Contains(f.body, want) {
			t.Errorf("body lacks %q:\n%s", want, f.body)
		}
	}

	f.err = &textproto.Error{Code: 550, Msg: "mailbox unavailable"}
	if err := Send(context.Background(), Email, "nobody@example.com", e); !errors.As(err, &se) || !se.Permanent || se.Status != 550 {
		t.Fatalf("SMTP 550 must be permanent: %v", err)
	}
	f.err = &textproto.Error{Code: 451, Msg: "try later"}
	if err := Send(context.Background(), Email, "oncall@example.com", e); !errors.As(err, &se) || se.Permanent {
		t.Fatalf("SMTP 451 must be retried: %v", err)
	}
}
