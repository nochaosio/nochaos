// Package mail sends the platform's plain-text e-mail (account e-mails from
// the API, alert notifications from the alerter) through SMTP.
package mail

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"fmt"
	"mime"
	"mime/quotedprintable"
	"net"
	"net/mail"
	"net/smtp"
	"strings"
	"time"
)

// Configured reports whether there is a server to send through.
func (m SMTP) Configured() bool { return m.Addr != "" }

// SMTP sends plain-text mail: Mailpit in kind, or a provider's relay with
// User/Password (PLAIN auth, which net/smtp only allows over TLS or to localhost;
// SendMail upgrades with STARTTLS when the server offers it).
type SMTP struct{ Addr, From, User, Password string }

// SendTimeout bounds one Send: connecting, the SMTP dialogue and the data.
// net/smtp.SendMail has no deadline at all, so a relay that accepts the
// connection and never answers would hold the sender forever.
const SendTimeout = 30 * time.Second

func (m SMTP) Send(to, subject, body string) error {
	ctx, cancel := context.WithTimeout(context.Background(), SendTimeout)
	defer cancel()
	return m.SendContext(ctx, to, subject, body)
}

// SendContext is Send bounded by ctx (and by SendTimeout when ctx has no
// earlier deadline): the connection is closed when ctx is done.
func (m SMTP) SendContext(ctx context.Context, to, subject, body string) error {
	if m.Addr == "" {
		return nil
	}
	msg, err := m.message(to, subject, body, time.Now())
	if err != nil {
		return err
	}
	// The envelope sender must be a bare address; the header keeps the display name.
	from := m.From
	if a, err := mail.ParseAddress(m.From); err == nil {
		from = a.Address
	}
	host, _, _ := net.SplitHostPort(m.Addr)
	var auth smtp.Auth
	if m.User != "" {
		auth = smtp.PlainAuth("", m.User, m.Password, host)
	}
	ctx, cancel := context.WithTimeout(ctx, SendTimeout)
	defer cancel()
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", m.Addr)
	if err != nil {
		return err
	}
	defer conn.Close()
	deadline, _ := ctx.Deadline()
	if err := conn.SetDeadline(deadline); err != nil {
		return err
	}
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	if err := sendOn(conn, host, auth, from, to, msg); err != nil {
		if ctx.Err() != nil {
			return fmt.Errorf("smtp %s: %w", m.Addr, ctx.Err())
		}
		return err
	}
	return nil
}

// sendOn is net/smtp.SendMail on an open connection: STARTTLS when the
// server offers it, AUTH when configured, then one message.
func sendOn(conn net.Conn, host string, auth smtp.Auth, from, to string, msg []byte) error {
	c, err := smtp.NewClient(conn, host)
	if err != nil {
		return err
	}
	defer c.Close()
	if ok, _ := c.Extension("STARTTLS"); ok {
		if err := c.StartTLS(&tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}); err != nil {
			return err
		}
	}
	if auth != nil {
		if ok, _ := c.Extension("AUTH"); !ok {
			return errors.New("smtp: server doesn't support AUTH")
		}
		if err := c.Auth(auth); err != nil {
			return err
		}
	}
	if err := c.Mail(from); err != nil {
		return err
	}
	if err := c.Rcpt(to); err != nil {
		return err
	}
	w, err := c.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write(msg); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	return c.Quit()
}

// message builds what relays and spam filters expect: Date, a Message-ID on the
// sender's domain, MIME headers, a 7-bit Subject (RFC 2047) and a
// quoted-printable body, so non-ASCII names survive relays without 8BITMIME.
func (m SMTP) message(to, subject, body string, now time.Time) ([]byte, error) {
	if strings.ContainsAny(to+subject+m.From, "\r\n") {
		return nil, fmt.Errorf("invalid header value")
	}
	domain := "localhost"
	if a, err := mail.ParseAddress(m.From); err == nil {
		if i := strings.LastIndex(a.Address, "@"); i >= 0 {
			domain = a.Address[i+1:]
		}
	}
	id := make([]byte, 16)
	_, _ = rand.Read(id)
	var b bytes.Buffer
	for _, h := range [][2]string{
		{"From", m.From}, {"To", to}, {"Subject", mime.QEncoding.Encode("utf-8", subject)},
		{"Date", now.UTC().Format(time.RFC1123Z)}, {"Message-ID", "<" + hex.EncodeToString(id) + "@" + domain + ">"},
		{"MIME-Version", "1.0"}, {"Content-Type", "text/plain; charset=utf-8"}, {"Content-Transfer-Encoding", "quoted-printable"},
	} {
		b.WriteString(h[0] + ": " + h[1] + "\r\n")
	}
	b.WriteString("\r\n")
	qp := quotedprintable.NewWriter(&b)
	if _, err := qp.Write([]byte(strings.ReplaceAll(body, "\n", "\r\n"))); err != nil {
		return nil, err
	}
	if err := qp.Close(); err != nil {
		return nil, err
	}
	return b.Bytes(), nil
}

// DefaultFrom is no-reply on the public domain (without a leading "app."),
// so mail is sent from the domain its links point to.
func DefaultFrom(publicURL string) string {
	host := publicURL
	if i := strings.Index(host, "://"); i >= 0 {
		host = host[i+3:]
	}
	host = strings.SplitN(host, "/", 2)[0]
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	host = strings.TrimPrefix(host, "app.")
	return "nochaos <no-reply@" + host + ">"
}

// FromEnv is the SMTP sender both binaries build from the same variables
// (SMTP_ADDR, SMTP_USER, SMTP_PASSWORD, MAIL_FROM); ok is false without
// SMTP_ADDR, where nothing can be sent.
func FromEnv(get func(key, def string) string, publicURL string) (SMTP, bool) {
	from := get("MAIL_FROM", "")
	if from == "" {
		from = DefaultFrom(publicURL)
	}
	m := SMTP{Addr: get("SMTP_ADDR", ""), User: get("SMTP_USER", ""), Password: get("SMTP_PASSWORD", ""), From: from}
	return m, m.Configured()
}
