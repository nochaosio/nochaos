package api

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

func TestLimitQueriesPerSessionAndTenant(t *testing.T) {
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	release := make(chan struct{})
	var started sync.WaitGroup
	h := s.limitQueries(func(w http.ResponseWriter, _ *http.Request, _ Session) {
		started.Done()
		<-release
		w.WriteHeader(http.StatusOK)
	})
	call := func(sess Session) int {
		rec := httptest.NewRecorder()
		h(rec, httptest.NewRequest(http.MethodGet, "/api/traces/search", nil), sess)
		return rec.Code
	}
	var done sync.WaitGroup
	hold := func(sess Session, n int) {
		started.Add(n)
		for range n {
			done.Add(1)
			go func() { defer done.Done(); call(sess) }()
		}
		started.Wait()
	}
	a := Session{ID: "s1", TenantID: "t1"}
	hold(a, maxQueriesPerSession)
	if code := call(a); code != http.StatusTooManyRequests {
		t.Fatalf("query over the session limit: code %d, want 429", code)
	}
	// Other sessions of the account still run, up to the account's limit.
	other := maxQueriesPerTenant - maxQueriesPerSession
	for i := 0; other > 0; i++ {
		n := min(other, maxQueriesPerSession)
		hold(Session{ID: "o" + string(rune('a'+i)), TenantID: "t1"}, n)
		other -= n
	}
	if code := call(Session{ID: "fresh", TenantID: "t1"}); code != http.StatusTooManyRequests {
		t.Fatalf("query over the account limit: code %d, want 429", code)
	}
	close(release)
	done.Wait()
	// Slots are given back when queries finish.
	release = make(chan struct{})
	close(release)
	started.Add(1)
	if code := call(a); code != http.StatusOK {
		t.Fatalf("after the queries finished: code %d, want 200", code)
	}
	if len(s.queries.n) != 0 {
		t.Fatalf("leaked slots: %v", s.queries.n)
	}
}
