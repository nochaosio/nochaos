package api

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

func TestParseLogPatternQuery(t *testing.T) {
	q, err := parseLogPatternQuery(url.Values{})
	if err != nil || q.Sort != "count" || q.Limit != logPatternsDefaultLimit {
		t.Fatalf("defaults: %+v %v", q, err)
	}
	q, err = parseLogPatternQuery(url.Values{"sort": {"surge"}, "severity": {"error"}, "limit": {"100000"}, "q": {"timeout"}})
	if err != nil || q.Sort != "surge" || q.Severity != "error" || q.Limit != logPatternsMaxLimit || q.Q != "timeout" {
		t.Fatalf("valid: %+v %v", q, err)
	}
	bad := []url.Values{
		{"sort": {"total; DROP TABLE log_patterns"}},
		{"severity": {"fatal"}},
		{"limit": {"0"}},
		{"limit": {"ten"}},
		{"q": {strings.Repeat("x", logPatternsMaxQuery+1)}},
		{"service": {strings.Repeat("s", 129)}},
		{"env": {strings.Repeat("e", 65)}},
	}
	for _, v := range bad {
		if _, err := parseLogPatternQuery(v); err == nil {
			t.Errorf("expected an error for %v", v)
		}
	}
}

func TestLogPatternOrdersCoverEverySort(t *testing.T) {
	for _, k := range []string{"count", "bytes", "new", "surge"} {
		if logPatternOrders[k] == "" {
			t.Errorf("no ORDER BY for %q", k)
		}
	}
}

func TestLogPatternBuckets(t *testing.T) {
	if b := logPatternSparkBucket(15 * time.Minute); b != 60 {
		t.Errorf("15m spark bucket %d", b)
	}
	if b := logPatternSparkBucket(24 * time.Hour); b != 2880 {
		t.Errorf("24h spark bucket %d", b)
	}
	if b := logPatternSeriesBucket(time.Hour); b != 60 {
		t.Errorf("1h series bucket %d", b)
	}
	if b := logPatternSeriesBucket(7 * 24 * time.Hour); b != 1680 {
		t.Errorf("7d series bucket %d", b)
	}
}

// Invalid input is rejected before any query runs (the server has no store here).
func TestLogPatternHandlersRejectBadInputBeforeTheDatabase(t *testing.T) {
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	s.parseRangeFn = func(*http.Request, string) (string, error) { return "1h", nil }
	sess := Session{TenantID: "t1"}

	rec := httptest.NewRecorder()
	s.logPatternsList(rec, httptest.NewRequest("GET", "/api/logs/patterns?sort=random", nil), sess)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("bad sort: %d", rec.Code)
	}
	for _, id := range []string{"x", "ABCDEF0123456789", "0123456789abcdef0", "../../etc"} {
		req := httptest.NewRequest("GET", "/api/logs/patterns/x", nil)
		req.SetPathValue("id", id)
		rec = httptest.NewRecorder()
		s.logPatternGet(rec, req, sess)
		if rec.Code != http.StatusNotFound {
			t.Fatalf("id %q: %d", id, rec.Code)
		}
	}
}
