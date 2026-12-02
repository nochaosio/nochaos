package api

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

func jobServer() *Server {
	return New(Config{}, nil, nil, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
}

// A pass has a deadline: a stuck job cannot hold its loop forever.
func TestJobPassHasADeadline(t *testing.T) {
	s := jobServer()
	var deadline time.Time
	s.pass(context.Background(), job{name: "t", every: time.Second, timeout: 50 * time.Millisecond, run: func(ctx context.Context) error {
		deadline, _ = ctx.Deadline()
		<-ctx.Done()
		return ctx.Err()
	}})
	if deadline.IsZero() || time.Until(deadline) > 0 {
		t.Fatalf("deadline %v", deadline)
	}
	if got := (job{every: time.Second}).passTimeout(); got != minJobTimeout {
		t.Fatalf("default timeout %v", got)
	}
	if got := (job{every: time.Hour}).passTimeout(); got != time.Hour {
		t.Fatalf("interval timeout %v", got)
	}
}

func TestForEachTenantBoundsAndContinues(t *testing.T) {
	var ts []store.Tenant
	for i := range 30 {
		ts = append(ts, store.Tenant{ID: "t" + string(rune('a'+i))})
	}
	var running, peak, done atomic.Int32
	err := forEachTenant(context.Background(), ts, 4, func(_ context.Context, tn store.Tenant) error {
		n := running.Add(1)
		for {
			p := peak.Load()
			if n <= p || peak.CompareAndSwap(p, n) {
				break
			}
		}
		time.Sleep(2 * time.Millisecond)
		running.Add(-1)
		done.Add(1)
		if tn.ID == "tc" {
			return errors.New("tenant c failed")
		}
		return nil
	})
	if err == nil || !strings.Contains(err.Error(), "tenant c") {
		t.Fatalf("err %v", err)
	}
	if done.Load() != 30 {
		t.Fatalf("one failure stopped the others: %d done", done.Load())
	}
	if p := peak.Load(); p > 4 || p < 2 {
		t.Fatalf("peak %d", p)
	}
}

type blockingMailer struct {
	mu      sync.Mutex
	sent    []string
	release chan struct{}
}

func (m *blockingMailer) Send(to, _, _ string) error {
	<-m.release
	m.mu.Lock()
	m.sent = append(m.sent, to)
	m.mu.Unlock()
	return nil
}

// sendMail never blocks the caller: a stuck relay fills a bounded queue and
// the overflow is dropped and counted, not one goroutine per message.
func TestMailQueueIsBounded(t *testing.T) {
	s := jobServer()
	m := &blockingMailer{release: make(chan struct{})}
	s.mailer = m
	total := mailQueueSize + mailWorkers + 10
	start := time.Now()
	for range total {
		s.sendMail("a@example.com", "s", "b")
	}
	if time.Since(start) > time.Second {
		t.Fatal("sendMail blocked")
	}
	// The workers hold up to one message each, the queue the next
	// mailQueueSize; the rest was dropped.
	close(m.release)
	deadline := time.Now().Add(5 * time.Second)
	for {
		m.mu.Lock()
		n := len(m.sent)
		m.mu.Unlock()
		if n >= mailQueueSize || time.Now().After(deadline) {
			break
		}
		time.Sleep(time.Millisecond)
	}
	m.mu.Lock()
	sent := len(m.sent)
	m.mu.Unlock()
	if sent < mailQueueSize || sent >= total {
		t.Fatalf("sent %d of %d (queue %d)", sent, total, mailQueueSize)
	}
	rec := httptest.NewRecorder()
	s.m.ServeHTTP(rec, nil)
	if !strings.Contains(rec.Body.String(), "oop_api_mail_dropped_total") {
		t.Fatal("dropped messages not counted")
	}
}
