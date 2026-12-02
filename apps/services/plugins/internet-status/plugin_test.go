package internetstatus

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/pkg/sdk/plugin"
	"github.com/nochaosio/nochaos/apps/services/pkg/sdk/plugintest"
)

// The contract every plugin passes: valid manifest, code that registers
// exactly what it declares, clean start and stop.
func TestConformance(t *testing.T) { plugintest.Conformance(t, New(), nil) }

// The route through the platform: before the first poll every provider is
// unknown (never operational), and the day of history only comes when asked.
func TestStatusRoute(t *testing.T) {
	ok := serve(t, `{"status":{"indicator":"none","description":"ok"},"incidents":[]}`, 200)
	bad := serve(t, `{"status":{"indicator":"critical","description":"down"},"incidents":[]}`, 200)
	saved := Providers
	t.Cleanup(func() { Providers = saved })
	Providers = []Provider{
		{ID: "a", Name: "A", Kind: KindStatuspage, Feed: ok.URL},
		{ID: "b", Name: "B", Kind: KindStatuspage, Feed: bad.URL},
	}
	pf := plugintest.Conformance(t, New(), nil)
	get := func(target string) response {
		rec := pf.Call(t, "GET /api/internet-status", target, plugin.Session{AccountID: "acme"})
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: HTTP %d", target, rec.Code)
		}
		var out response
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	before := get("")
	if before.Counts[Unknown] != 2 || before.AgeSeconds != nil {
		t.Fatalf("before the first poll: %+v", before)
	}
	if err := pf.RunJob(t, "poll"); err != nil {
		t.Fatal(err)
	}
	after := get("")
	if after.Worst != Major || after.Providers[0].ID != "b" || after.Providers[0].History != nil || after.EverySeconds != 120 {
		t.Fatalf("after a poll: worst %s, first %s, history %v, every %d", after.Worst, after.Providers[0].ID, after.Providers[0].History, after.EverySeconds)
	}
	if h := get("/api/internet-status?history=1").Providers[0].History; len(h) != 1 {
		t.Fatalf("history on demand: %v", h)
	}
}
