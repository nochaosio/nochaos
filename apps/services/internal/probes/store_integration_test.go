//go:build integration

package probes

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/ids"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/internal/testedition"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// Run with: DATABASE_URL=... go test -tags integration ./internal/probes/
func setup(t *testing.T) (*Store, string, string) {
	t.Helper()
	ctx := context.Background()
	pool, err := db.Connect(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		t.Skip("no postgres:", err)
	}
	t.Cleanup(pool.Close)
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	st := &store.Store{DB: pool}
	tenant := func() string {
		n := "p" + ids.TenantID()
		_, tn, _, err := st.Signup(ctx, n+"@example.com", n, "x", "", signals.Personal, "")
		if err != nil {
			t.Fatal(err)
		}
		if err := testedition.Start(ctx, pool, tn.ID); err != nil {
			t.Fatal(err)
		}
		return tn.ID
	}
	// Commercial probe limits, like a plan of the managed service (the
	// suite checks them): 10 probes, one run a minute at most.
	lim := testedition.Limits{Q: edition.Quota{Commercial: true, Plan: "starter", MaxProbes: 10, MinProbeIntervalS: 60}}
	return &Store{DB: pool, Quotas: lim}, tenant(), tenant()
}

func TestProbeLifecycleAndIsolation(t *testing.T) {
	ctx := context.Background()
	s, a, b := setup(t)

	// Custom module with a secret.
	m := Module{Name: "api-login", Prober: HTTP, Config: Config{HTTP: &HTTPConfig{Method: "POST", BasicAuth: &BasicAuth{Username: "u", Password: "pw"}}}}
	if err := s.CreateModule(ctx, a, &m); err != nil {
		t.Fatal(err)
	}
	if err := s.CreateModule(ctx, a, &Module{Name: "api-login", Prober: TCP}); !errors.Is(err, ErrModuleTaken) {
		t.Fatalf("duplicate module name: %v", err)
	}
	mods, err := s.Modules(ctx, b)
	if err != nil || len(mods) != len(Builtins) {
		t.Fatalf("account b sees %d modules (%v), want only the built-ins", len(mods), err)
	}

	p := Probe{TenantID: a, Name: "Login API", Target: "api.example.com/login", Module: "api-login", IntervalS: 60, TimeoutS: 5, Enabled: true}
	if err := s.Create(ctx, &p); err != nil {
		t.Fatal(err)
	}
	if p.Target != "https://api.example.com/login" || p.ID == "" {
		t.Fatalf("created %+v", p)
	}
	if err := s.Create(ctx, &Probe{TenantID: a, Name: "Login API", Target: "example.com", Module: "http_2xx", IntervalS: 60}); !errors.Is(err, ErrNameTaken) {
		t.Fatalf("duplicate probe name: %v", err)
	}
	if err := s.Create(ctx, &Probe{TenantID: a, Name: "too fast", Target: "example.com", Module: "http_2xx", IntervalS: 10}); err == nil {
		t.Fatal("an interval under the plan minimum must be refused")
	}
	if err := s.Create(ctx, &Probe{TenantID: a, Name: "db", Target: "example.com", Module: "tcp_connect", IntervalS: 60}); err == nil {
		t.Fatal("a tcp target without a port must be refused")
	}
	if _, err := s.Get(ctx, b, p.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("account b reads account a's probe: %v", err)
	}
	if err := s.Delete(ctx, b, p.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("account b deletes account a's probe: %v", err)
	}
	if err := s.DeleteModule(ctx, a, m.ID); !errors.Is(err, ErrModuleInUse) {
		t.Fatalf("deleting a module in use: %v", err)
	}

	// Renaming the module renames it in its probes; the redacted password is kept.
	up := m.Redacted()
	up.Name = "api-login-v2"
	if err := s.UpdateModule(ctx, a, &up); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Get(ctx, a, p.ID)
	stored, _ := s.ModuleByID(ctx, a, m.ID)
	if got.Module != "api-login-v2" || stored.Config.HTTP.BasicAuth.Password != "pw" {
		t.Fatalf("rename: probe module %q, password kept %v", got.Module, stored.Config.HTTP.BasicAuth.Password == "pw")
	}
	up.Prober = TCP
	if err := s.UpdateModule(ctx, a, &up); err == nil {
		t.Fatal("changing the prober of a module in use must be refused")
	}

	// Claim takes the due probe once and moves its schedule.
	if _, err := s.DB.Exec(ctx, `UPDATE probes SET next_run_at = now() - interval '1 second' WHERE id=$1`, p.ID); err != nil {
		t.Fatal(err)
	}
	claimed, err := s.Claim(ctx, 1000)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, c := range claimed {
		if c.ID == p.ID {
			found = c.TenantID == a
		}
	}
	if !found {
		t.Fatal("the due probe was not claimed with its tenant")
	}
	again, _ := s.Claim(ctx, 1000)
	for _, c := range again {
		if c.ID == p.ID {
			t.Fatal("a probe was claimed twice in one interval")
		}
	}

	// Results: 3 up, 2 down, 1 up -> one closed incident of 2 checks.
	base := time.Now().Add(-10 * time.Minute).UTC().Truncate(time.Second)
	outcomes := []bool{true, true, true, false, false, true}
	for i, ok := range outcomes {
		r := Result{At: base.Add(time.Duration(i) * time.Minute), Success: ok, DurationMs: float64(100 + i*10), StatusCode: 200, Location: "test",
			Info: Info{Phases: Phases{Connect: 10, Processing: 80}}}
		if !ok {
			r.StatusCode, r.Error = 503, "status 503, expected 2xx"
		}
		if err := s.Save(ctx, a, p.ID, r); err != nil {
			t.Fatal(err)
		}
		n, _, _, _ := s.Consecutive(ctx, a, p.ID)
		want := 0
		if !ok {
			want = map[int]int{3: 1, 4: 2}[i]
		}
		if n != want {
			t.Fatalf("after check %d the failure streak is %d, want %d", i, n, want)
		}
	}
	got, _ = s.Get(ctx, a, p.ID)
	if got.LastSuccess == nil || !*got.LastSuccess || got.StateSince == nil || !got.StateSince.Equal(base.Add(5*time.Minute)) {
		t.Fatalf("summary: last_success %v state_since %v", got.LastSuccess, got.StateSince)
	}
	d, err := s.Detail(ctx, got, time.Now().Add(-time.Hour), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if d.Checks != 6 || d.Failures != 2 || d.Uptime == nil || *d.Uptime < 66.6 || *d.Uptime > 66.7 {
		t.Fatalf("detail: %d checks, %d failures, uptime %v", d.Checks, d.Failures, d.Uptime)
	}
	if len(d.Incidents) != 1 || d.Incidents[0].Checks != 2 || d.Incidents[0].End == nil || d.Incidents[0].Duration != 120 || d.Incidents[0].Error == "" {
		t.Fatalf("incidents: %+v", d.Incidents)
	}
	if len(d.Buckets) == 0 || d.Buckets[0].Phases.Connect != 10 {
		t.Fatalf("buckets: %+v", d.Buckets)
	}
	sums, err := s.Summaries(ctx, a, 60)
	if err != nil || sums[p.ID] == nil || len(sums[p.ID].Recent) != 6 || sums[p.ID].Checks24h != 6 {
		t.Fatalf("summaries: %+v %v", sums[p.ID], err)
	}
	if bs, _ := s.Summaries(ctx, b, 60); len(bs) != 0 {
		t.Fatal("account b sees account a's results")
	}
	checks, uptime, p95, err := s.Window(ctx, a, p.ID, time.Hour)
	if err != nil || checks != 6 || uptime < 66 || p95 == nil {
		t.Fatalf("window: %d %v %v %v", checks, uptime, p95, err)
	}
	fails, _ := s.Results(ctx, got, time.Now().Add(-time.Hour), time.Now(), true, 10)
	if len(fails) != 2 || fails[0].StatusCode != 503 {
		t.Fatalf("failed results: %+v", fails)
	}

	// Changing the target resets the history.
	got.Target = "https://api.example.com/v2/login"
	if err := s.Update(ctx, &got); err != nil {
		t.Fatal(err)
	}
	after, _ := s.Get(ctx, a, p.ID)
	if after.LastRunAt != nil || after.Failures != 0 {
		t.Fatalf("summary not reset: %+v", after)
	}
	if sums, _ := s.Summaries(ctx, a, 60); sums[p.ID] != nil {
		t.Fatal("results of the old target kept")
	}

	// Pause, delete.
	if err := s.SetEnabled(ctx, a, p.ID, false); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete(ctx, a, p.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteModule(ctx, a, m.ID); err != nil {
		t.Fatalf("deleting the unused module: %v", err)
	}
}

func TestProbeLimit(t *testing.T) {
	ctx := context.Background()
	s, a, _ := setup(t)
	lim, err := s.Limits(ctx, a)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < lim.MaxProbes; i++ {
		p := Probe{TenantID: a, Name: "p" + string(rune('a'+i%26)) + string(rune('a'+i/26)), Target: "example.com", Module: "icmp", IntervalS: 300}
		if err := s.Create(ctx, &p); err != nil {
			t.Fatalf("probe %d of %d: %v", i+1, lim.MaxProbes, err)
		}
	}
	err = s.Create(ctx, &Probe{TenantID: a, Name: "one too many", Target: "example.com", Module: "icmp", IntervalS: 300})
	if !errors.Is(err, ErrLimit) {
		t.Fatalf("over the limit: %v", err)
	}
}
