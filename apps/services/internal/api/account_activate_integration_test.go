//go:build integration

package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// A tenant becomes active only with every backend healthy, and its events
// are open from that same moment (no window where events are refused).
func TestActivationOpensEvents(t *testing.T) {
	srv, ts, st, rdb := setupIntegration(t)
	healthy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {}))
	defer healthy.Close()
	srv.backendURL = func(string, string) string { return healthy.URL }
	_, tenant := signupClient(t, ts.URL)
	ctx := context.Background()
	if err := srv.activate(ctx); err != nil {
		t.Fatal(err)
	}
	tn, _ := st.Tenant(ctx, tenant)
	if tn.Status != store.StatusActive {
		t.Fatalf("status %s", tn.Status)
	}
	if v, _ := rdb.Get(ctx, keys.TenantEvents(tenant)).Result(); v != "1" {
		t.Fatalf("events must be open at activation, got %q", v)
	}
}
