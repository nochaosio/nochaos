package collector

import (
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/objstore"
	"github.com/nochaosio/nochaos/apps/services/internal/rum"
	"github.com/nochaosio/nochaos/apps/services/internal/rumstore"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

type fixedPlans map[string]string

func (f fixedPlans) TenantPlan(_ context.Context, t string) (string, error) { return f[t], nil }

// newService builds a collector without a database: enough for the HTTP
// layer (headers, body limits, CORS), which never reaches the store.
func newService(t *testing.T) *Service {
	t.Helper()
	return New(Config{MaxBodyBytes: 1024, MaxEvents: 10, PlanLimits: planLimits}, &rumstore.Store{}, objstore.NewMemory(), fixedPlans{}, metrics.New(), slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)))
}

func gz(t *testing.T, s string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := gzip.NewWriter(&buf)
	if _, err := zw.Write([]byte(s)); err != nil {
		t.Fatal(err)
	}
	_ = zw.Close()
	return buf.Bytes()
}

func TestRequestsWithoutTheEdgeTenantAreRefused(t *testing.T) {
	h := newService(t).Handler()
	for _, tenant := range []string{"", "T-ABCDEFGH", "../x", "abcdefg"} {
		req := httptest.NewRequest(http.MethodPost, "/v1/rum/events", strings.NewReader(`{}`))
		if tenant != "" {
			req.Header.Set(HeaderTenant, tenant)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Errorf("tenant %q: %d", tenant, rec.Code)
		}
	}
}

func TestBodyLimitAppliesToTheDecompressedStream(t *testing.T) {
	h := newService(t).Handler()
	// 100 KB of zeros gzips to a few hundred bytes: the limit must still trip.
	bomb := gz(t, `{"session_id":"`+strings.Repeat("a", 100_000)+`"}`)
	req := httptest.NewRequest(http.MethodPost, "/v1/rum/events", bytes.NewReader(bomb))
	req.Header.Set(HeaderTenant, "abcdefgh")
	req.Header.Set("Content-Encoding", "gzip")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
	req = httptest.NewRequest(http.MethodPost, "/v1/rum/events", strings.NewReader("not gzip"))
	req.Header.Set(HeaderTenant, "abcdefgh")
	req.Header.Set("Content-Encoding", "gzip")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("invalid gzip: %d", rec.Code)
	}
}

func TestValidationRunsBeforeTheStore(t *testing.T) {
	h := newService(t).Handler()
	cases := map[string]string{
		`{"session_id":"bad","seq":1,"events":[{"type":2,"timestamp":1}]}`:                                  "session_id",
		`{"session_id":"0f2f8b0c-1f2e-4a4a-9a1a-6f6b1b2c3d4e","seq":0,"events":[{"type":2,"timestamp":1}]}`: "seq",
		`{"session_id":"0f2f8b0c-1f2e-4a4a-9a1a-6f6b1b2c3d4e","seq":1,"events":[]}`:                         "events",
		`{"session_id":"0f2f8b0c-1f2e-4a4a-9a1a-6f6b1b2c3d4e","seq":1,"events":[{"type":3,"timestamp":1}]}`: "full snapshot",
	}
	for body, want := range cases {
		req := httptest.NewRequest(http.MethodPost, "/v1/rum/events", strings.NewReader(body))
		req.Header.Set(HeaderTenant, "abcdefgh")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), want) {
			t.Errorf("%s: %d %s", body, rec.Code, rec.Body.String())
		}
	}
	// Too many events for the configured batch size.
	events := strings.Repeat(`{"type":3,"timestamp":1},`, 11)
	req := httptest.NewRequest(http.MethodPost, "/v1/rum/events", strings.NewReader(`{"session_id":"0f2f8b0c-1f2e-4a4a-9a1a-6f6b1b2c3d4e","seq":1,"events":[`+events+`{"type":2,"timestamp":1}]}`))
	req.Header.Set(HeaderTenant, "abcdefgh")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "exceeds the limit") {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
}

// Forged or skewed dates are refused before anything is stored: the store
// of newService has no database, so reaching it would panic.
func TestClientClockOutsideTheWindowIsRefused(t *testing.T) {
	h := newService(t).Handler()
	now := time.Now()
	cases := map[string]time.Time{
		"ahead of the server clock": now.Add(365 * 24 * time.Hour),
		"session retention":         now.Add(-60 * 24 * time.Hour),
	}
	for want, ts := range cases {
		body := `{"session_id":"0f2f8b0c-1f2e-4a4a-9a1a-6f6b1b2c3d4e","seq":1,"events":[{"type":2,"timestamp":` + strconv.FormatInt(ts.UnixMilli(), 10) + `}]}`
		req := httptest.NewRequest(http.MethodPost, "/v1/rum/events", strings.NewReader(body))
		req.Header.Set(HeaderTenant, "abcdefgh")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), want) {
			t.Errorf("%s: %d %s", want, rec.Code, rec.Body.String())
		}
	}
}

func TestCheckClockTolerance(t *testing.T) {
	now := time.Now()
	plan := entitlement{RetentionDays: 7} // the sessions retention of the default plan
	at := func(d time.Duration) *rum.Batch {
		ms := now.Add(d).UnixMilli()
		return &rum.Batch{StartTS: ms, EndTS: ms}
	}
	if err := checkClock(now, plan, at(4*time.Minute)); err != nil {
		t.Fatalf("a small skew is accepted: %v", err)
	}
	if err := checkClock(now, plan, at(-3*24*time.Hour)); err != nil {
		t.Fatalf("inside the retention: %v", err)
	}
	if err := checkClock(now, plan, at(6*time.Minute)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("6 min ahead: %v", err)
	}
}

func TestCORSAndPreflight(t *testing.T) {
	h := newService(t).Handler()
	req := httptest.NewRequest(http.MethodOptions, "/v1/rum/events", nil)
	req.Header.Set("Origin", "https://shop.example.com")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent || rec.Header().Get("Access-Control-Allow-Origin") != "*" || !strings.Contains(rec.Header().Get("Access-Control-Allow-Headers"), "authorization") {
		t.Fatalf("%d %v", rec.Code, rec.Header())
	}
	req = httptest.NewRequest(http.MethodGet, "/v1/rum/health", nil)
	req.Header.Set(HeaderTenant, "abcdefgh")
	req.Header.Set(HeaderEnv, "staging")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"environment":"staging"`) {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
}

func TestPlanCacheFallsBackToTheDefaultPlan(t *testing.T) {
	calls := 0
	lookup := func(context.Context, string) (string, error) { calls++; return "", context.DeadlineExceeded }
	svc := newService(t)
	svc.plans.lookup = lookup
	if p := svc.plans.get(context.Background(), "abcdefgh"); p.ID != defaultPlan || p.RUM.Replay {
		t.Fatalf("default plan expected: %s", p.ID)
	}
	svc.plans.lookup = func(context.Context, string) (string, error) { return "pro", nil }
	if p := svc.plans.get(context.Background(), "abcdefgh"); p.ID != "pro" || !p.RUM.Replay {
		t.Fatal("pro includes session replay")
	}
	// Cached within the TTL: the lookup is not called again.
	svc.plans.lookup = lookup
	before := calls
	if p := svc.plans.get(context.Background(), "abcdefgh"); p.ID != "pro" || !p.RUM.Replay || calls != before {
		t.Fatal("cache miss")
	}
}

func TestSignalFromRUMPath(t *testing.T) {
	for _, p := range []string{"/v1/rum/events", "/v1/rum/sessions/x/close", "/v1/rum/identify", "/v1/rum/health"} {
		if sig, ok := signals.FromPath(p); !ok || sig != signals.Sessions {
			t.Errorf("%s: %q %v", p, sig, ok)
		}
	}
	if _, ok := signals.FromPath("/v1/rumx"); ok {
		t.Fatal("look-alike prefix must not match")
	}
}

func TestWritesOutliveACancelledRequest(t *testing.T) {
	// The browser may abort the request right after the body was sent (a tab
	// closing during a keepalive flush): the storage and index writes must
	// still run to completion, on their own timeout.
	ctx, cancel := context.WithCancel(context.Background())
	req := httptest.NewRequest(http.MethodPost, "/v1/rum/events", strings.NewReader(`{}`)).WithContext(ctx)
	cancel()
	d, dcancel := detached(req)
	defer dcancel()
	if err := d.Err(); err != nil {
		t.Fatalf("detached context already done: %v", err)
	}
	if dl, ok := d.Deadline(); !ok || time.Until(dl) > ingestTimeout {
		t.Fatalf("detached context must carry the ingest timeout, got deadline %v ok=%v", dl, ok)
	}
}
