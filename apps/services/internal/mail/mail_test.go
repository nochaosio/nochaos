package mail

import (
	"io"
	"mime"
	"mime/quotedprintable"
	"net/mail"
	"strings"
	"testing"
	"time"
)

func TestMailMessage(t *testing.T) {
	m := SMTP{From: "nochaos <no-reply@nochaos.io>"}
	raw, err := m.message("a@b.io", "You were invited to Açaí & Cia Ltda on nochaos", "Olá, Açaí!\nhttps://x/invite?token=ab\n", time.Date(2026, 10, 30, 1, 2, 3, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	head := strings.SplitN(string(raw), "\r\n\r\n", 2)[0]
	for _, c := range head {
		if c > 127 {
			t.Fatalf("8-bit byte in the headers: %q", head)
		}
	}
	msg, err := mail.ReadMessage(strings.NewReader(string(raw)))
	if err != nil {
		t.Fatal(err)
	}
	subject, err := new(mime.WordDecoder).DecodeHeader(msg.Header.Get("Subject"))
	if err != nil || subject != "You were invited to Açaí & Cia Ltda on nochaos" {
		t.Fatalf("subject %q %v", subject, err)
	}
	if d, err := msg.Header.Date(); err != nil || !d.Equal(time.Date(2026, 10, 30, 1, 2, 3, 0, time.UTC)) {
		t.Fatalf("date %v %v", d, err)
	}
	if id := msg.Header.Get("Message-ID"); !strings.HasPrefix(id, "<") || !strings.HasSuffix(id, "@nochaos.io>") {
		t.Fatalf("message-id %q", id)
	}
	if msg.Header.Get("MIME-Version") != "1.0" || msg.Header.Get("Content-Transfer-Encoding") != "quoted-printable" {
		t.Fatalf("mime headers %v", msg.Header)
	}
	body, _ := io.ReadAll(quotedprintable.NewReader(msg.Body))
	if string(body) != "Olá, Açaí!\r\nhttps://x/invite?token=ab\r\n" {
		t.Fatalf("body %q", body)
	}
	if _, err := m.message("a@b.io\r\nBcc: x@y", "s", "b", time.Now()); err == nil {
		t.Fatal("header injection accepted")
	}
}

func TestDefaultMailFrom(t *testing.T) {
	for in, want := range map[string]string{
		"https://nochaos.io":                 "nochaos <no-reply@nochaos.io>",
		"http://localhost:18080":             "nochaos <no-reply@localhost>",
		"https://app.example.com/some/path/": "nochaos <no-reply@example.com>",
	} {
		if got := DefaultFrom(in); got != want {
			t.Errorf("%s: %q, want %q", in, got, want)
		}
	}
}
