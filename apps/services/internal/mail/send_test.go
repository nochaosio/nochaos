package mail

import (
	"bufio"
	"context"
	"net"
	"strings"
	"testing"
	"time"
)

// A relay that accepts the connection and never answers costs the sender
// at most its context, not forever (net/smtp.SendMail has no deadline).
func TestSendContextStopsOnASilentRelay(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			defer c.Close() // never greets
		}
	}()
	m := SMTP{Addr: ln.Addr().String(), From: "nochaos <no-reply@example.com>"}
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	start := time.Now()
	if err := m.SendContext(ctx, "a@example.com", "s", "b"); err == nil {
		t.Fatal("a silent relay must fail")
	}
	if took := time.Since(start); took > 2*time.Second {
		t.Fatalf("took %v", took)
	}
}

// The SMTP dialogue still delivers a message to a relay that answers.
func TestSendContextDelivers(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	got := make(chan string, 1)
	go func() {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		r := bufio.NewReader(c)
		write := func(s string) { _, _ = c.Write([]byte(s + "\r\n")) }
		write("220 test ESMTP")
		var data strings.Builder
		inData := false
		for {
			line, err := r.ReadString('\n')
			if err != nil {
				return
			}
			if inData {
				if line == ".\r\n" {
					inData = false
					write("250 queued")
					continue
				}
				data.WriteString(line)
				continue
			}
			switch cmd := strings.ToUpper(strings.TrimSpace(line)); {
			case strings.HasPrefix(cmd, "EHLO"):
				write("250 test")
			case strings.HasPrefix(cmd, "MAIL"), strings.HasPrefix(cmd, "RCPT"):
				write("250 ok")
			case cmd == "DATA":
				inData = true
				write("354 go on")
			case cmd == "QUIT":
				write("221 bye")
				got <- data.String()
				return
			default:
				write("502 no")
			}
		}
	}()
	m := SMTP{Addr: ln.Addr().String(), From: "nochaos <no-reply@example.com>"}
	if err := m.Send("a@example.com", "hello", "body"); err != nil {
		t.Fatal(err)
	}
	select {
	case d := <-got:
		if !strings.Contains(d, "Subject: hello") || !strings.Contains(d, "body") {
			t.Fatalf("data: %q", d)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("no message")
	}
}
