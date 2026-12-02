package api

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

func TestParsePatternFilter(t *testing.T) {
	ok := []string{"", "kind=retry_storm", "kind=circuit_breaker&status=active", "kind=cascade&status=resolved&env=prod&service=checkout"}
	for _, q := range ok {
		v, _ := url.ParseQuery(q)
		if _, err := parsePatternFilter(v); err != nil {
			t.Errorf("%q: %v", q, err)
		}
	}
	long := make([]byte, 300)
	for i := range long {
		long[i] = 'a'
	}
	bad := []string{"kind=storm", "kind=RETRY_STORM", "status=open", "service=" + string(long), "env=" + string(long[:65])}
	for _, q := range bad {
		v, _ := url.ParseQuery(q)
		if _, err := parsePatternFilter(v); err == nil {
			t.Errorf("%q: accepted", q)
		}
	}
	v, _ := url.ParseQuery("kind=cascade&status=active&env=prod&service=payment")
	f, _ := parsePatternFilter(v)
	if !reflect.DeepEqual(f, patternFilter{env: []string{"prod"}, kind: "cascade", status: "active", service: "payment"}) {
		t.Fatalf("filter %+v", f)
	}
	// A list of environments is normalized (trimmed, deduplicated, sorted);
	// an invalid item is refused.
	v, _ = url.ParseQuery("env=staging, prod,staging")
	if f, err := parsePatternFilter(v); err != nil || !reflect.DeepEqual(f.env, []string{"prod", "staging"}) {
		t.Fatalf("list: %+v %v", f, err)
	}
	for _, e := range []string{`prod,a"|b`, "prod,Staging", "prod,a b"} {
		v, _ = url.ParseQuery(url.Values{"env": {e}}.Encode())
		if _, err := parsePatternFilter(v); err == nil {
			t.Errorf("env %q: accepted", e)
		}
	}
}

func TestFailurePatternFinish(t *testing.T) {
	now := time.Date(2026, 10, 9, 12, 0, 0, 0, time.UTC)
	ended := now.Add(-50 * time.Minute)
	p := FailurePattern{Status: "resolved", StartedAt: now.Add(-55 * time.Minute), LastSeen: ended, EndedAt: &ended}
	p.finish(now)
	if p.DurationS != 300 || p.Stale || p.Chain == nil || p.SampleTraces == nil {
		t.Fatalf("resolved: %+v", p)
	}
	a := FailurePattern{Status: "active", StartedAt: now.Add(-3 * time.Minute), LastSeen: now.Add(-time.Minute)}
	a.finish(now)
	if a.DurationS != 120 || a.Stale {
		t.Fatalf("active: %+v", a)
	}
	st := FailurePattern{Status: "active", StartedAt: now.Add(-time.Hour), LastSeen: now.Add(-30 * time.Minute)}
	st.finish(now)
	if !st.Stale {
		t.Fatal("an active episode without updates for 30 min is stale")
	}
	neg := FailurePattern{Status: "active", StartedAt: now, LastSeen: now.Add(-time.Minute)}
	neg.finish(now)
	if neg.DurationS != 0 {
		t.Fatalf("negative duration: %v", neg.DurationS)
	}
}

func TestFailurePatternHandlersRejectBadInputBeforeTheDatabase(t *testing.T) {
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	s.parseRangeFn = func(*http.Request, string) (string, error) { return "1h", nil }
	for _, q := range []string{"kind=x", "status=gone"} {
		rec := httptest.NewRecorder()
		s.failurePatternsList(rec, httptest.NewRequest("GET", "/api/failure-patterns?"+q, nil), Session{TenantID: "t1"})
		if rec.Code != http.StatusBadRequest {
			t.Errorf("%s: %d", q, rec.Code)
		}
	}
	for _, id := range []string{"x", "../../etc", "0123456789ABCDEF", "0123456789abcdef0"} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/api/failure-patterns/x", nil)
		req.SetPathValue("id", id)
		s.failurePatternGet(rec, req, Session{TenantID: "t1"})
		if rec.Code != http.StatusNotFound {
			t.Errorf("%q: %d", id, rec.Code)
		}
	}
}
