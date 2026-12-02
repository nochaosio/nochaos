package api

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

// The RED services table is evaluated once per tenant, range and environment
// within redCacheTTL, however many tabs poll it (issue #53).
func TestREDServicesCachedPerTenantRangeEnv(t *testing.T) {
	var hits atomic.Int64
	be := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"status":"success","data":{"resultType":"vector","result":[]}}`)
	}))
	defer be.Close()
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil)), client: be.Client()}
	s.backendURL = func(string, string) string { return be.URL }
	s.parseRangeFn = func(r *http.Request, _ string) (string, error) { return r.URL.Query().Get("range"), nil }
	s.redCache = newREDCache(s)

	call := func(tenant, q string) {
		t.Helper()
		rec := httptest.NewRecorder()
		s.redServices(rec, httptest.NewRequest(http.MethodGet, "/api/red/services?"+q, nil), Session{TenantID: tenant})
		if rec.Code != http.StatusOK {
			t.Fatalf("%s %s: code %d %s", tenant, q, rec.Code, rec.Body.String())
		}
	}
	call("aaaaaaaa", "range=1h")
	per := hits.Load()
	if per == 0 {
		t.Fatal("the first call must query the backend")
	}
	call("aaaaaaaa", "range=1h")
	if hits.Load() != per {
		t.Fatalf("second call within the TTL queried the backend again (%d -> %d)", per, hits.Load())
	}
	call("bbbbbbbb", "range=1h") // another tenant never reads the first one's table
	call("aaaaaaaa", "range=6h")
	call("aaaaaaaa", "range=1h&env=prod")
	if got := hits.Load(); got != 4*per {
		t.Fatalf("backend hits %d, want %d (one evaluation per tenant, range and env)", got, 4*per)
	}
}

// The Overview is shared the same way: one evaluation of its 14 queries per
// tenant, range and environment within redCacheTTL.
func TestREDOverviewCachedPerTenantRangeEnv(t *testing.T) {
	var hits atomic.Int64
	be := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"status":"success","data":{"resultType":"vector","result":[]}}`)
	}))
	defer be.Close()
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil)), client: be.Client()}
	s.backendURL = func(string, string) string { return be.URL }
	s.parseRangeFn = func(r *http.Request, _ string) (string, error) { return r.URL.Query().Get("range"), nil }
	s.overviewCache = newOverviewCache(s)

	call := func(tenant, q string) map[string]any {
		t.Helper()
		rec := httptest.NewRecorder()
		s.redOverview(rec, httptest.NewRequest(http.MethodGet, "/api/red/overview?"+q, nil), Session{TenantID: tenant})
		if rec.Code != http.StatusOK {
			t.Fatalf("%s %s: code %d %s", tenant, q, rec.Code, rec.Body.String())
		}
		var body map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		return body
	}
	first := call("aaaaaaaa", "range=1h")
	per := hits.Load()
	if per != 14 {
		t.Fatalf("one Overview runs 14 queries, got %d", per)
	}
	for _, k := range []string{"range", "step_seconds", "current", "previous", "requests_by_service", "errors_by_service", "latency"} {
		if _, ok := first[k]; !ok {
			t.Fatalf("answer lost %q: %v", k, first)
		}
	}
	call("aaaaaaaa", "range=1h")
	if hits.Load() != per {
		t.Fatalf("second call within the TTL queried the backend again (%d -> %d)", per, hits.Load())
	}
	call("bbbbbbbb", "range=1h")
	call("aaaaaaaa", "range=6h")
	call("aaaaaaaa", "range=1h&env=prod")
	if got := hits.Load(); got != 4*per {
		t.Fatalf("backend hits %d, want %d (one evaluation per tenant, range and env)", got, 4*per)
	}
}
