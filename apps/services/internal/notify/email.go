package notify

import (
	"context"
	"errors"
	"fmt"
	"net/mail"
	"net/textproto"
	"strings"
)

// EmailSender delivers one plain-text e-mail (internal/mail.SMTP in the
// binaries). The notify package only needs this, so it stays below the mail
// transport in the layers.
type EmailSender interface {
	Send(to, subject, body string) error
}

// ContextSender is an EmailSender that also stops when a context is done
// (internal/mail.SMTP); the worker's deadline then bounds e-mail sends too.
type ContextSender interface {
	SendContext(ctx context.Context, to, subject, body string) error
}

// Mailer is the sender for e-mail channels, set once at start by the API and
// the alerter (SetMailer). nil means e-mail is not configured on the platform.
var Mailer EmailSender

// SetMailer installs the e-mail sender; pass nil when SMTP is not configured.
func SetMailer(m EmailSender) { Mailer = m }

// ErrNoMailer means the platform has no SMTP server: e-mail channels cannot
// be created or used.
var ErrNoMailer = errors.New("e-mail notifications are not configured on this platform (SMTP_ADDR)")

// validateEmail accepts one bare address (no display name, no list).
func validateEmail(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	a, err := mail.ParseAddress(s)
	if err != nil || a.Name != "" || a.Address != s || len(s) > 254 || strings.ContainsAny(s, ",;\r\n") {
		return "", errors.New("enter one e-mail address, like oncall@example.com")
	}
	at := strings.LastIndex(s, "@")
	if at < 1 || !strings.Contains(s[at+1:], ".") {
		return "", errors.New("enter one e-mail address, like oncall@example.com")
	}
	return s, nil
}

// emailHint shows the first character of the mailbox and the domain: o…@example.com.
func emailHint(addr string) string {
	at := strings.LastIndex(addr, "@")
	if at < 1 {
		return "****"
	}
	return addr[:1] + "…" + addr[at:]
}

// emailMessage is the subject and the plain-text body of a notification.
func emailMessage(e Event) (subject, body string) {
	subject = "[nochaos] " + truncate(title(e), 180)
	var b strings.Builder
	b.WriteString(title(e) + "\n\n")
	if d := detail(e); d != "" {
		b.WriteString(d + "\n\n")
	}
	if e.Transition != "test" {
		env := e.Environment
		if env == "" {
			env = "all"
		}
		fmt.Fprintf(&b, "Severity: %s\nEnvironment: %s\n", e.Severity, env)
		if e.RuleKind != "" {
			fmt.Fprintf(&b, "Rule type: %s\n", e.RuleKind)
		}
		if !e.At.IsZero() {
			fmt.Fprintf(&b, "At: %s\n", e.At.UTC().Format("2006-01-02 15:04 UTC"))
		}
		b.WriteString("\n")
	}
	if e.Link != "" {
		b.WriteString("Open it: " + e.Link + "\n\n")
	}
	b.WriteString("--\nThis address is a notification channel of a nochaos account. An admin of the account can remove it in Settings, Notifications.\n")
	return subject, b.String()
}

// sendEmail delivers through Mailer. SMTP 5xx replies (mailbox does not
// exist, refused) are permanent; anything else is retried by the worker.
func sendEmail(ctx context.Context, to string, e Event) error {
	if Mailer == nil {
		return &SendError{Permanent: true, Msg: ErrNoMailer.Error()}
	}
	subject, body := emailMessage(e)
	send := Mailer.Send
	if cm, ok := Mailer.(ContextSender); ok {
		send = func(to, subject, body string) error { return cm.SendContext(ctx, to, subject, body) }
	}
	if err := send(to, subject, body); err != nil {
		se := &SendError{Msg: "e-mail: " + err.Error()}
		var te *textproto.Error
		if errors.As(err, &te) && te.Code >= 500 {
			se.Permanent, se.Status = true, te.Code
		}
		return se
	}
	return nil
}
