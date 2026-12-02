package api

import (
	"net/http"
	"sync"
)

// Concurrent expensive queries (searches and raw store queries over the
// tenant's backends) one session, and one account, may have in flight. A
// page fires a few at once; 20 parallel 24 h trace searches from one session
// (issue #63) only load the tenant's stores. In-process, so per API replica.
const (
	maxQueriesPerSession = 6
	maxQueriesPerTenant  = 20
)

// queryLimiter counts in-flight queries per key.
type queryLimiter struct {
	mu sync.Mutex
	n  map[string]int
}

// acquire takes a slot for every key, or none when one is at its limit.
func (l *queryLimiter) acquire(keys []string, limits []int) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.n == nil {
		l.n = map[string]int{}
	}
	for i, k := range keys {
		if l.n[k] >= limits[i] {
			return false
		}
	}
	for _, k := range keys {
		l.n[k]++
	}
	return true
}

func (l *queryLimiter) release(keys []string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, k := range keys {
		if l.n[k]--; l.n[k] <= 0 {
			delete(l.n, k)
		}
	}
}

// limitQueries answers 429 when the caller already has too many expensive
// queries running.
func (s *Server) limitQueries(h func(http.ResponseWriter, *http.Request, Session)) func(http.ResponseWriter, *http.Request, Session) {
	return func(w http.ResponseWriter, r *http.Request, sess Session) {
		caller := "s:" + sess.ID
		if sess.MCP {
			caller = "m:" + sess.MCPTokenID
		}
		keys := []string{caller, "t:" + sess.TenantID}
		if !s.queries.acquire(keys, []int{maxQueriesPerSession, maxQueriesPerTenant}) {
			s.m.Inc("oop_api_queries_rejected_total")
			writeError(w, http.StatusTooManyRequests, "too many queries running at once, wait for the current ones to finish")
			return
		}
		defer s.queries.release(keys)
		h(w, r, sess)
	}
}
