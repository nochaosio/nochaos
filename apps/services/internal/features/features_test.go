package features

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/open-feature/go-sdk-contrib/providers/ofrep"
	"github.com/open-feature/go-sdk/openfeature"
	"github.com/open-feature/go-sdk/openfeature/memprovider"
)

func subject(plan string) func(context.Context) (Subject, error) {
	return func(context.Context) (Subject, error) { return Subject{Plan: plan, Kind: "personal"}, nil }
}

// client registers a provider under its own domain, so tests do not share
// the global OpenFeature provider.
func client(t *testing.T, p openfeature.FeatureProvider) *openfeature.Client {
	t.Helper()
	if err := openfeature.SetNamedProviderAndWait(t.Name(), p); err != nil {
		t.Fatal(err)
	}
	return openfeature.NewClient(t.Name())
}

func flag(on bool, byPlan map[string]bool) memprovider.InMemoryFlag {
	variant := "off"
	if on {
		variant = "on"
	}
	f := memprovider.InMemoryFlag{
		State: memprovider.Enabled, DefaultVariant: variant,
		Variants: map[string]any{"on": true, "off": false},
	}
	if byPlan != nil {
		eval := func(_ memprovider.InMemoryFlag, ctx openfeature.FlattenedContext) (any, openfeature.ProviderResolutionDetail) {
			if v, ok := byPlan[ctx["plan"].(string)]; ok {
				return v, openfeature.ProviderResolutionDetail{Reason: openfeature.TargetingMatchReason}
			}
			return on, openfeature.ProviderResolutionDetail{Reason: openfeature.DefaultReason}
		}
		f.ContextEvaluator = &eval
	}
	return f
}

func TestNilFlagsTurnEverythingOn(t *testing.T) {
	var f *Flags
	set := f.Modules(context.Background(), "t1", subject("starter"))
	for _, m := range All {
		if !set.On(m) {
			t.Fatalf("%s off without a provider", m)
		}
	}
}

func TestFlagsOffAndTargetingByPlan(t *testing.T) {
	c := client(t, memprovider.NewInMemoryProvider(map[string]memprovider.InMemoryFlag{
		Infrastructure.Key(): flag(false, nil),
		Events.Key():         flag(true, map[string]bool{"starter": false}),
	}))
	f := New(c, time.Minute)
	starter := f.Modules(context.Background(), "t1", subject("starter"))
	if starter.On(Infrastructure) || starter.On(Events) {
		t.Fatalf("starter: %v", starter)
	}
	// A module without a flag stays on.
	if !starter.On(APM) || !starter.On(Alerts) {
		t.Fatalf("missing flags must fail open: %v", starter)
	}
	team := f.Modules(context.Background(), "t2", subject("team"))
	if !team.On(Events) || team.On(Infrastructure) {
		t.Fatalf("team: %v", team)
	}
}

func TestTargetingKeyIsTheTenant(t *testing.T) {
	var got atomic.Value
	eval := func(_ memprovider.InMemoryFlag, ctx openfeature.FlattenedContext) (any, openfeature.ProviderResolutionDetail) {
		got.Store(ctx[openfeature.TargetingKey])
		return true, openfeature.ProviderResolutionDetail{}
	}
	c := client(t, memprovider.NewInMemoryProvider(map[string]memprovider.InMemoryFlag{
		APM.Key(): {State: memprovider.Enabled, DefaultVariant: "on", Variants: map[string]any{"on": true}, ContextEvaluator: &eval},
	}))
	// The resolver cannot override the tenant used as targeting key.
	New(c, time.Minute).Modules(context.Background(), "t9", func(context.Context) (Subject, error) {
		return Subject{Tenant: "someone-else", Plan: "pro"}, nil
	})
	if got.Load() != "t9" {
		t.Fatalf("targeting key = %v", got.Load())
	}
}

func TestCacheHonoursTTL(t *testing.T) {
	c := client(t, memprovider.NewInMemoryProvider(map[string]memprovider.InMemoryFlag{APM.Key(): flag(true, nil)}))
	f := New(c, 10*time.Second)
	var clock atomic.Int64 // read by the background reload too
	clock.Store(1000)
	f.now = func() time.Time { return time.Unix(clock.Load(), 0) }
	var calls atomic.Int32
	sub := func(context.Context) (Subject, error) { calls.Add(1); return Subject{}, nil }
	f.Modules(context.Background(), "t1", sub)
	f.Modules(context.Background(), "t1", sub)
	if calls.Load() != 1 {
		t.Fatalf("cached call reloaded the subject: %d", calls.Load())
	}
	// Past the TTL the cached set answers at once and one reload runs behind it.
	clock.Add(11)
	if set := f.Modules(context.Background(), "t1", sub); !set.On(APM) {
		t.Fatalf("stale set: %v", set)
	}
	deadline := time.Now().Add(2 * time.Second)
	for calls.Load() != 2 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	// Joining the tenant's in-flight load waits for the reload to finish.
	f.group.Do("t1", func() (any, error) { return nil, nil }) //nolint:errcheck
	if calls.Load() != 2 {
		t.Fatalf("expired entry not reloaded: %d", calls.Load())
	}
	// Far past the TTL the entry is reloaded before answering.
	clock.Add(3600)
	f.Modules(context.Background(), "t1", sub)
	if calls.Load() != 3 {
		t.Fatalf("old entry not reloaded in line: %d", calls.Load())
	}
}

// Concurrent misses of one tenant cost one load (one subject query and one
// round of flag evaluations), not one per caller.
func TestConcurrentMissesLoadOnce(t *testing.T) {
	c := client(t, memprovider.NewInMemoryProvider(map[string]memprovider.InMemoryFlag{APM.Key(): flag(true, nil)}))
	f := New(c, time.Minute)
	var calls atomic.Int32
	release := make(chan struct{})
	sub := func(context.Context) (Subject, error) {
		calls.Add(1)
		<-release
		return Subject{}, nil
	}
	var wg sync.WaitGroup
	for range 20 {
		wg.Go(func() { f.Modules(context.Background(), "t1", sub) })
	}
	time.Sleep(50 * time.Millisecond) // let every caller join the load
	close(release)
	wg.Wait()
	if n := calls.Load(); n != 1 {
		t.Fatalf("loads: %d", n)
	}
}

func TestSubjectErrorStillEvaluates(t *testing.T) {
	c := client(t, memprovider.NewInMemoryProvider(map[string]memprovider.InMemoryFlag{Logs.Key(): flag(false, nil)}))
	set := New(c, time.Minute).Modules(context.Background(), "t1", func(context.Context) (Subject, error) {
		return Subject{}, errors.New("db down")
	})
	if set.On(Logs) {
		t.Fatal("a global off flag must apply even without the plan")
	}
}

// flagd down (OFREP endpoint failing): every module stays on, except the
// ones that fail closed.
func TestProviderDownFailsOpen(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()
	c := client(t, ofrep.NewProvider(srv.URL, ofrep.WithTimeout(time.Second)))
	set := New(c, time.Minute).Modules(context.Background(), "t1", subject("starter"))
	for _, m := range All {
		if set.On(m) != m.Default() {
			t.Fatalf("%s on=%v while flagd is down, want its default %v", m, set.On(m), m.Default())
		}
	}
	if set.On(MCP) {
		t.Fatal("mcp must stay off while flagd is down")
	}
}

// End to end over OFREP, the protocol flagd serves in the cluster.
func TestOFREPOffFlag(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/ofrep/v1/evaluate/flags/"+Infrastructure.Key() {
			_, _ = w.Write([]byte(`{"key":"module.infrastructure","value":false,"reason":"STATIC","variant":"off"}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte(`{"key":"x","errorCode":"FLAG_NOT_FOUND"}`))
	}))
	defer srv.Close()
	c := client(t, ofrep.NewProvider(srv.URL, ofrep.WithTimeout(time.Second)))
	set := New(c, time.Minute).Modules(context.Background(), "t1", subject("starter"))
	if set.On(Infrastructure) {
		t.Fatal("infrastructure should be off")
	}
	if !set.On(APM) {
		t.Fatal("a flag flagd does not know stays on")
	}
	if set.On(MCP) {
		t.Fatal("mcp is off unless a flag turns it on")
	}
}

// The MCP module is on only for the accounts a rule targets.
func TestMCPOnlyWhereTargeted(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/ofrep/v1/evaluate/flags/"+MCP.Key() {
			var body struct {
				Context map[string]any `json:"context"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			on := body.Context["targetingKey"] == "t-on"
			_, _ = fmt.Fprintf(w, `{"key":"module.mcp","value":%v,"reason":"TARGETING_MATCH"}`, on)
			return
		}
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte(`{"key":"x","errorCode":"FLAG_NOT_FOUND"}`))
	}))
	defer srv.Close()
	c := client(t, ofrep.NewProvider(srv.URL, ofrep.WithTimeout(time.Second)))
	f := New(c, time.Minute)
	if !f.Modules(context.Background(), "t-on", subject("pro")).On(MCP) {
		t.Fatal("targeted tenant should have mcp on")
	}
	if f.Modules(context.Background(), "t-off", subject("pro")).On(MCP) {
		t.Fatal("other tenants keep mcp off")
	}
}

// The opt-in list reaches flagd as a JSON array, which the module.mcp rule
// reads with {"in": ["mcp", {"var": "optin"}]} (checked against flagd v0.17).
func TestOptInReachesFlagd(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		var body struct {
			Context map[string]any `json:"context"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		on := false
		if list, ok := body.Context["optin"].([]any); ok {
			for _, m := range list {
				on = on || m == "mcp"
			}
		}
		_, _ = fmt.Fprintf(w, `{"key":"module.mcp","value":%v,"reason":"TARGETING_MATCH"}`, on)
	}))
	defer srv.Close()
	f := New(client(t, ofrep.NewProvider(srv.URL, ofrep.WithTimeout(time.Second))), time.Minute)
	in := func(context.Context) (Subject, error) { return Subject{Plan: "pro", OptIn: []string{"mcp"}}, nil }
	if !f.Modules(context.Background(), "t-in", in).On(MCP) {
		t.Fatal("an opted-in account should have mcp on")
	}
	if f.Modules(context.Background(), "t-out", subject("pro")).On(MCP) {
		t.Fatal("without the opt-in mcp stays off")
	}
}

func TestSetOnUnknownModule(t *testing.T) {
	if !(Set{}).On(Module("new-thing")) {
		t.Fatal("unknown module must be on")
	}
	if (Set{}).On(MCP) {
		t.Fatal("mcp missing from a set is off")
	}
}
