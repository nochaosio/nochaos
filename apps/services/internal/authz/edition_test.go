package authz

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"go.opentelemetry.io/collector/pdata/ptrace"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

// The community edition admits by token, status, rate guard and payload
// limits only: no admission by plan, even with an admission store wired.
func TestCommunityHasNoPlanAdmission(t *testing.T) {
	f := setup(t)
	db := newFakeAdmission(10) // an allowance of 10 bytes: any real request is over it
	f.srv = New(Config{PathPrefix: "/check", Admission: db, CheckPayload: true}, f.rdb, metrics.New())
	f.srv.now = func() time.Time { return f.clock }
	send := func(body []byte, ct string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/check/v1/traces", bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+f.token)
		req.Header.Set("Content-Type", ct)
		rec := httptest.NewRecorder()
		f.srv.ServeHTTP(rec, req)
		return rec
	}
	traces := ptrace.NewTraces()
	sp := traces.ResourceSpans().AppendEmpty().ScopeSpans().AppendEmpty().Spans().AppendEmpty()
	sp.SetName(strings.Repeat("x", 200))
	ok, _ := (&ptrace.ProtoMarshaler{}).MarshalTraces(traces)
	for i := 0; i < 20; i++ {
		if rec := send(ok, "application/x-protobuf"); rec.Code != http.StatusOK {
			t.Fatalf("request %d: %d %s", i, rec.Code, rec.Body)
		}
	}
	if db.calls.Load() != 0 {
		t.Fatalf("the community edition leased plan allowance %d times", db.calls.Load())
	}
	// The payload limits still protect the stores and the stream jobs.
	nest(sp.Attributes(), 40)
	deep, _ := (&ptrace.ProtoMarshaler{}).MarshalTraces(traces)
	if rec := send(deep, "application/x-protobuf"); rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "depth") {
		t.Fatalf("deep payload in the community edition: %d %s", rec.Code, rec.Body)
	}
}

// The rate guard comes from the installation's Guards, not from a plan.
func TestCommunityRateGuard(t *testing.T) {
	f := setup(t)
	g := edition.DefaultGuards()
	g.RateLimitRPS = 5
	f.srv = New(Config{PathPrefix: "/check", Limits: edition.NoLimits{Guards: g}}, f.rdb, metrics.New())
	f.srv.now = func() time.Time { return f.clock }
	codes := map[int]int{}
	for i := 0; i < 30; i++ {
		codes[f.call("/v1/traces", "Bearer "+f.token).Code]++
	}
	if codes[http.StatusOK] != 10 || codes[http.StatusTooManyRequests] != 20 { // burst = 2 x rps
		t.Fatalf("rate guard of 5 rps: %v", codes)
	}
	g.RateLimitRPS = 0
	f.srv = New(Config{PathPrefix: "/check", Limits: edition.NoLimits{Guards: g}}, f.rdb, metrics.New())
	for i := 0; i < 3000; i++ {
		if code := f.call("/v1/traces", "Bearer "+f.token).Code; code != http.StatusOK {
			t.Fatalf("rate guard off, request %d: %d", i, code)
		}
	}
}
