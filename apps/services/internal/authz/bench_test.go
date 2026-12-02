package authz

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"
	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/ptrace"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/state"
	"github.com/nochaosio/nochaos/apps/services/internal/tokens"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// benchServer answers from its local cache after the first request; the
// clock moves 100 ms per call so the rate limiter keeps admitting, and
// admission is the in-memory fakeAdmission.
func benchServer(b *testing.B, admission bool) (*Server, string) {
	b.Helper()
	mr := miniredis.RunT(b)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr(), MaxRetries: -1})
	cfg := Config{PathPrefix: "/check", FreshFor: 1 << 62, StaleFor: 1 << 62}
	if admission {
		cfg.Admission = newFakeAdmission(1 << 62)
	}
	srv := New(cfg, rdb, metrics.New())
	var clock atomic.Int64
	clock.Store(time.Unix(1_700_000_000, 0).UnixNano())
	srv.now = func() time.Time { return time.Unix(0, clock.Add(int64(100*time.Millisecond))) }
	token, hash, _ := tokens.Generate()
	st := state.State{R: rdb}
	ctx := context.Background()
	if err := st.PutToken(ctx, hash, "abcdefgh", "staging"); err != nil {
		b.Fatal(err)
	}
	if err := st.SetTenant(ctx, "abcdefgh", "active", "starter"); err != nil {
		b.Fatal(err)
	}
	return srv, token
}

func traces(spans int) []byte {
	td := ptrace.NewTraces()
	ss := td.ResourceSpans().AppendEmpty().ScopeSpans().AppendEmpty().Spans()
	for range spans {
		sp := ss.AppendEmpty()
		sp.SetName("GET /api/orders")
		sp.Attributes().PutStr("http.route", "/api/orders/{id}")
	}
	b, _ := (&ptrace.ProtoMarshaler{}).MarshalTraces(td)
	return b
}

func benchRequest(token string, body []byte) *http.Request {
	req := httptest.NewRequest(http.MethodPost, "/check/v1/traces", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/x-protobuf")
	return req
}

func BenchmarkDecide(b *testing.B) {
	srv, token := benchServer(b, false)
	b.ReportAllocs()
	for b.Loop() {
		if code, _, _, _, _ := srv.decide(benchRequest(token, nil)); code != http.StatusOK {
			b.Fatal(code)
		}
	}
}

func BenchmarkDecideAdmission(b *testing.B) {
	srv, token := benchServer(b, true)
	body := traces(20)
	b.ReportAllocs()
	for b.Loop() {
		if code, _, _, _, reason := srv.decide(benchRequest(token, body)); code != http.StatusOK {
			b.Fatal(code, reason)
		}
	}
}

// ServeHTTP is decide plus the decision metrics.
func BenchmarkServeHTTP(b *testing.B) {
	srv, token := benchServer(b, false)
	w := httptest.NewRecorder()
	b.ReportAllocs()
	for b.Loop() {
		srv.ServeHTTP(w, benchRequest(token, nil))
	}
}

func BenchmarkServeHTTPParallel(b *testing.B) {
	srv, token := benchServer(b, false)
	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		w := httptest.NewRecorder()
		for pb.Next() {
			srv.ServeHTTP(w, benchRequest(token, nil))
		}
	})
}

func BenchmarkMeteredAmountTraces(b *testing.B) {
	body := traces(20)
	b.ReportAllocs()
	b.SetBytes(int64(len(body)))
	for b.Loop() {
		if _, err := meteredAmount(benchRequest("", body), signals.Traces); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkMeteredAmountLogsJSON(b *testing.B) {
	ld := plog.NewLogs()
	lr := ld.ResourceLogs().AppendEmpty()
	lr.Resource().Attributes().PutStr("tenant.id", "abcdefgh")
	recs := lr.ScopeLogs().AppendEmpty().LogRecords()
	for range 20 {
		recs.AppendEmpty().Body().SetStr("order 42 shipped to warehouse 7")
	}
	body, _ := (&plog.JSONMarshaler{}).MarshalLogs(ld)
	b.ReportAllocs()
	b.SetBytes(int64(len(body)))
	for b.Loop() {
		req := benchRequest("", body)
		req.Header.Set("Content-Type", "application/json")
		if _, err := meteredAmount(req, signals.Logs); err != nil {
			b.Fatal(err)
		}
	}
}
