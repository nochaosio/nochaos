package api

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

// With a shared dev stack, components left out are "disabled", not "down",
// so a tenant still turns active with only the sub-stack it needs.
func TestProbeSkipsComponentsNotDeployed(t *testing.T) {
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {}))
	defer up.Close()
	if err := backends.Configure("metrics=" + up.URL + ",traces=" + up.URL); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = backends.Configure("") })
	s := New(Config{}, nil, nil, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	hs := s.probe(context.Background(), "abcdefgh", true)
	want := map[string]string{"metrics": "ok", "traces": "ok", "logs": "disabled", "events": "disabled", "grafana": "disabled", "jaeger": "disabled"}
	for _, h := range hs {
		if want[h.Component] != h.Status {
			t.Errorf("%s = %s, want %s", h.Component, h.Status, want[h.Component])
		}
	}
	if !allHealthy(hs) {
		t.Fatal("a sub-stack must be enough to activate the tenant")
	}
}

func TestProbeStillFailsWhenADeployedComponentIsDown(t *testing.T) {
	if err := backends.Configure("metrics=http://127.0.0.1:1"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = backends.Configure("") })
	s := New(Config{}, nil, nil, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if allHealthy(s.probe(context.Background(), "abcdefgh", false)) {
		t.Fatal("a deployed component that is down must block activation")
	}
}
