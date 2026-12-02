//go:build integration

package api

import (
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
)

// Fake data: an admin turns it on for an environment; every signal reaches
// the ingestion endpoint with a key of its own, which is revoked when the
// run is turned off, and sending stops.
func TestFakeData(t *testing.T) {
	srv, ts, st, rdb := setupCommunity(t)
	var mu sync.Mutex
	paths := map[string]int{}
	auth := map[string]bool{}
	var hits atomic.Int64
	ingest := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		mu.Lock()
		paths[r.URL.Path]++
		auth[r.Header.Get("Authorization")] = true
		mu.Unlock()
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(ingest.Close)
	srv.cfg.FakeDataEndpoint = ingest.URL

	if _, err := srv.SetupDefaultAdmin(t.Context()); err != nil {
		t.Fatal(err)
	}
	c := newClient(t, ts.URL)
	if code := c.do("POST", "/api/auth/login", map[string]string{"login": "admin", "password": "admin"}, nil); code != 200 {
		t.Fatalf("sign-in: %d", code)
	}
	if code := c.do("POST", "/api/auth/password", map[string]string{"current_password": "admin", "new_password": "a-long-password"}, nil); code != 204 {
		t.Fatalf("password change: %d", code)
	}
	var state struct {
		Available, On     bool
		Rate, Environment string
	}
	if code := c.do("GET", "/api/fake-data", nil, &state); code != 200 || !state.Available || state.On {
		t.Fatalf("fake data before: %d %+v", code, state)
	}
	for _, bad := range []map[string]any{
		{"rate": "huge", "minutes": 15, "environment": "production"},
		{"rate": "low", "minutes": 7, "environment": "production"},
		{"rate": "low", "minutes": 15, "environment": "nope"},
	} {
		if code := c.do("PUT", "/api/fake-data", bad, nil); code != 400 {
			t.Fatalf("start %v: %d, want 400", bad, code)
		}
	}
	if code := c.do("PUT", "/api/fake-data", map[string]any{"rate": "high", "minutes": 15, "environment": "production"}, &state); code != 200 || !state.On || state.Rate != "high" || state.Environment != "production" {
		t.Fatalf("start: %d %+v", code, state)
	}
	// Traces, logs, metrics and events arrive, all with the run's key.
	deadline := time.Now().Add(20 * time.Second)
	for {
		mu.Lock()
		got := paths["/v1/traces"] > 0 && paths["/v1/logs"] > 0 && paths["/v1/metrics"] > 0 && paths["/v1/events"] > 0
		mu.Unlock()
		if got {
			break
		}
		if time.Now().After(deadline) {
			mu.Lock()
			t.Fatalf("signals received: %v", paths)
		}
		time.Sleep(200 * time.Millisecond)
	}
	mu.Lock()
	if len(auth) != 1 {
		t.Fatalf("keys used: %d, want 1", len(auth))
	}
	mu.Unlock()
	tenant := func() string {
		var me struct{ Tenant struct{ ID string } }
		c.do("GET", "/api/me", nil, &me)
		return me.Tenant.ID
	}()
	tokenID, _ := rdb.Get(t.Context(), keys.FakeDataToken(tenant)).Result()
	if tokenID == "" {
		t.Fatal("no key recorded for the run")
	}

	// Always: no end time, on until turned off; it replaces the run that was on.
	var always struct {
		On, Always bool
		Until      string
	}
	if code := c.do("PUT", "/api/fake-data", map[string]any{"rate": "low", "minutes": 0, "environment": "production"}, &always); code != 200 || !always.On || !always.Always || always.Until != "" {
		t.Fatalf("start always: %d %+v", code, always)
	}
	if ttl := rdb.TTL(t.Context(), keys.FakeData(tenant)).Val(); ttl != -1 {
		t.Fatalf("an always run expires: ttl %v", ttl)
	}
	toks, err := st.Tokens(t.Context(), tenant)
	if err != nil {
		t.Fatal(err)
	}
	for _, tk := range toks {
		if tk.ID == tokenID && tk.RevokedAt == nil {
			t.Fatal("the replaced run's key is still active")
		}
	}
	tokenID, _ = rdb.Get(t.Context(), keys.FakeDataToken(tenant)).Result()

	if code := c.do("DELETE", "/api/fake-data", nil, nil); code != 204 {
		t.Fatalf("stop: %d", code)
	}
	if code := c.do("GET", "/api/fake-data", nil, &state); code != 200 || state.On {
		t.Fatalf("fake data after stop: %+v", state)
	}
	toks, err = st.Tokens(t.Context(), tenant)
	if err != nil {
		t.Fatal(err)
	}
	for _, tk := range toks {
		if tk.ID == tokenID && tk.RevokedAt == nil {
			t.Fatal("the run's key is still active after stop")
		}
	}
	// The sender stops at the next tick.
	if err := srv.fakeDataTick(t.Context()); err != nil {
		t.Fatal(err)
	}
	time.Sleep(time.Second)
	before := hits.Load()
	time.Sleep(3 * time.Second)
	if after := hits.Load(); after > before+2 { // a request in flight may land
		t.Fatalf("still sending after stop: %d then %d", before, after)
	}
}

// Only admins turn fake data on or off; any member sees whether it is on.
func TestFakeDataRoles(t *testing.T) {
	for _, c := range []struct {
		method, path, want string
	}{
		{"GET", "/api/fake-data", "viewer"},
		{"PUT", "/api/fake-data", "admin"},
		{"DELETE", "/api/fake-data", "admin"},
	} {
		if got := requiredRole(c.method, c.path); got != c.want {
			t.Fatalf("%s %s: %s, want %s", c.method, c.path, got, c.want)
		}
	}
}
