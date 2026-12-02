package api

import (
	"math"
	"strings"
	"testing"
	"time"
)

// windowsAt sums per-minute counts (minute i covers [base+i, base+i+1)) into
// the evaluation windows ending at minute end (exclusive), as the SQL does.
func windowsAt(minutes []sloCounts, end int, windowDays int) map[string]sloCounts {
	out := map[string]sloCounts{}
	sum := func(d time.Duration) sloCounts {
		var c sloCounts
		for i := end - int(d/time.Minute); i < end; i++ {
			if i >= 0 && i < len(minutes) {
				c = c.add(minutes[i])
			}
		}
		return c
	}
	for _, w := range sloWindows {
		out[w.Key] = sum(w.D)
	}
	out[sloWindowKey] = sum(time.Duration(windowDays) * 24 * time.Hour)
	return out
}

func near(a, b float64) bool { return math.Abs(a-b) < 1e-3 }

func alertByName(st SLOStatus, name string) SLOAlert {
	for _, a := range st.Alerts {
		if a.Name == name {
			return a
		}
	}
	return SLOAlert{}
}

// The desk check of the slo-burn-rate scenario: a 99% SLO, ten minutes of 100
// requests, 50 of them failed in m3 and m4.
func TestEvaluateSLODeskCheck(t *testing.T) {
	minutes := make([]sloCounts, 10)
	for i := range minutes {
		minutes[i] = sloCounts{Total: 100}
	}
	minutes[3].Bad, minutes[4].Bad = 50, 50
	base := time.Date(2026, 10, 9, 12, 0, 0, 0, time.UTC)
	since := base
	cases := []struct {
		at                 int
		burn5m, burn1h     float64
		pageFast, pageSlow bool
	}{
		{3, 0, 0, false, false},
		{4, 12.5, 12.5, false, true},
		{5, 20, 20, true, true},
		{6, 20, 16.667, true, true},
		{7, 20, 14.286, false, true},
		{8, 20, 12.5, false, true},
		{9, 10, 11.111, false, true},
		{10, 0, 10, false, true},
	}
	for _, c := range cases {
		st := evaluateSLO(sloInput{Objective: 0.99, WindowDays: 30, WindowEnd: base.Add(time.Duration(c.at) * time.Minute),
			Windows: windowsAt(minutes, c.at, 30), DataSince: &since})
		if !near(st.BurnRates["5m"], c.burn5m) || !near(st.BurnRates["1h"], c.burn1h) {
			t.Fatalf("M%d: burn 5m %v 1h %v, want %v %v", c.at, st.BurnRates["5m"], st.BurnRates["1h"], c.burn5m, c.burn1h)
		}
		if f := alertByName(st, "page_fast").Firing; f != c.pageFast {
			t.Fatalf("M%d: page_fast %v", c.at, f)
		}
		if f := alertByName(st, "page_slow").Firing; f != c.pageSlow {
			t.Fatalf("M%d: page_slow %v", c.at, f)
		}
		if !alertByName(st, "page_fast").Partial {
			t.Fatalf("M%d: a 1 h window over 10 minutes of history is partial", c.at)
		}
	}
	// At M10 the budget allowed 1% of 1,000 = 10 bad requests and 100 happened.
	st := evaluateSLO(sloInput{Objective: 0.99, WindowDays: 30, WindowEnd: base.Add(10 * time.Minute), Windows: windowsAt(minutes, 10, 30), DataSince: &since})
	if !near(st.Budget, -9) || !near(st.BudgetConsumed, 10) || st.State != sloExhausted {
		t.Fatalf("M10: budget %v consumed %v state %s", st.Budget, st.BudgetConsumed, st.State)
	}
	if st.TimeToExhaustion == nil || *st.TimeToExhaustion != 0 {
		t.Fatalf("exhausted budget: time to exhaustion %v", st.TimeToExhaustion)
	}
	if st.SLI == nil || !near(*st.SLI, 0.9) || st.Good != 900 || st.Bad != 100 || st.Total != 1000 {
		t.Fatalf("sli %v good %d bad %d", st.SLI, st.Good, st.Bad)
	}
	if !near(st.Coverage, 10.0/(30*24*60)) {
		t.Fatalf("coverage %v", st.Coverage)
	}
}

func TestEvaluateSLONoTrafficIsNeverHealthy(t *testing.T) {
	st := evaluateSLO(sloInput{Objective: 0.999, WindowDays: 30, WindowEnd: time.Now(), Windows: map[string]sloCounts{}})
	if st.State != sloNoData || st.SLI != nil || st.Budget != 1 || st.Coverage != 0 || len(st.Alerts) != 0 || st.TimeToExhaustion != nil {
		t.Fatalf("%+v", st)
	}
}

func TestEvaluateSLOStates(t *testing.T) {
	end := time.Date(2026, 10, 9, 12, 0, 0, 0, time.UTC)
	since := end.Add(-30 * 24 * time.Hour)
	w := func(burns map[string]float64) map[string]sloCounts {
		// objective 0.999: bad per 100k events = burn * 100
		out := map[string]sloCounts{}
		for k, b := range burns {
			out[k] = sloCounts{Total: 100000, Bad: int64(b * 100)}
		}
		return out
	}
	ok := evaluateSLO(sloInput{Objective: 0.999, WindowDays: 30, WindowEnd: end, DataSince: &since,
		Windows: w(map[string]float64{"5m": 0.5, "30m": 0.5, "1h": 0.5, "2h": 0.5, "6h": 0.5, "1d": 0.5, "3d": 0.5, "window": 0.5})})
	if ok.State != sloOK || !near(ok.Budget, 0.5) || ok.Coverage != 1 {
		t.Fatalf("ok: %+v", ok)
	}
	for _, a := range ok.Alerts {
		if a.Partial || a.Firing {
			t.Fatalf("full history, low burn: %+v", a)
		}
	}
	// 0.5 of the budget left, burning 0.5x over the last hour: 0.5 * 30 d / 0.5.
	if ok.TimeToExhaustion == nil || *ok.TimeToExhaustion != 30*24*3600 {
		t.Fatalf("time to exhaustion %v", ok.TimeToExhaustion)
	}
	ticket := evaluateSLO(sloInput{Objective: 0.999, WindowDays: 30, WindowEnd: end, DataSince: &since,
		Windows: w(map[string]float64{"5m": 0, "30m": 0, "1h": 0, "2h": 1.5, "6h": 1.5, "1d": 0.5, "3d": 1.2, "window": 0.5})})
	if ticket.State != sloWarning || !alertByName(ticket, "ticket_slow").Firing || alertByName(ticket, "ticket_fast").Firing {
		t.Fatalf("ticket: %+v", ticket)
	}
	if ticket.TimeToExhaustion != nil {
		t.Fatalf("nothing burns in the last hour: %v", *ticket.TimeToExhaustion)
	}
	page := evaluateSLO(sloInput{Objective: 0.999, WindowDays: 30, WindowEnd: end, DataSince: &since,
		Windows: w(map[string]float64{"5m": 20, "30m": 20, "1h": 15, "2h": 10, "6h": 3, "1d": 1, "3d": 0.5, "window": 0.2})})
	if page.State != sloBreaching || !alertByName(page, "page_fast").Firing || alertByName(page, "page_slow").Firing {
		t.Fatalf("page: %+v", page)
	}
	// 0.8 left at 15x: 0.8 * 30 d / 15
	if page.TimeToExhaustion == nil || *page.TimeToExhaustion != math.Round(0.8*30*24*3600/15) {
		t.Fatalf("time to exhaustion %v", page.TimeToExhaustion)
	}
}

func TestScaledFactorKeepsTheBudgetShare(t *testing.T) {
	want := map[int][]float64{30: {14.4, 6, 3, 1}, 28: {13.44, 5.6, 2.8, 1}, 7: {3.36, 1.4, 1, 1}}
	for days, fs := range want {
		for i, r := range sloAlertRules {
			if got := scaledFactor(r, days); !near(got, fs[i]) {
				t.Fatalf("%s on %d d: %v, want %v", r.Name, days, got, fs[i])
			}
		}
	}
}

func TestBurnRateAndBudgetEdgeCases(t *testing.T) {
	if burnRate(sloCounts{}, 0.99) != 0 || budgetRemaining(sloCounts{}, 0.99) != 1 {
		t.Fatal("no traffic")
	}
	// Corrupt rows (bad > total) are clamped, never above a 100% error rate.
	if !near(burnRate(sloCounts{Total: 10, Bad: 50}, 0.9), 10) {
		t.Fatal("clamp")
	}
	if round6(math.NaN()) != 0 || round6(math.Inf(1)) != 0 {
		t.Fatal("NaN/Inf must not reach JSON")
	}
}

func TestSLOStep(t *testing.T) {
	cases := map[time.Duration]time.Duration{
		15 * time.Minute:    time.Minute,
		time.Hour:           time.Minute,
		6 * time.Hour:       time.Minute,
		24 * time.Hour:      5 * time.Minute,
		72 * time.Hour:      15 * time.Minute,
		7 * 24 * time.Hour:  30 * time.Minute,
		30 * 24 * time.Hour: 2 * time.Hour,
	}
	for rng, want := range cases {
		if got := sloStep(rng, sloChartPoints); got != want {
			t.Fatalf("%v: %v, want %v", rng, got, want)
		}
	}
}

func TestRollingCounts(t *testing.T) {
	got := rollingCounts(sloCounts{Total: 10, Bad: 1},
		[]sloCounts{{5, 1}, {5, 0}, {0, 0}},
		[]sloCounts{{3, 1}, {20, 0}, {0, 0}})
	want := []sloCounts{{12, 1}, {0, 0}, {0, 0}} // never negative
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("%d: %+v, want %+v", i, got[i], want[i])
		}
	}
}

func TestBuildSLOSeries(t *testing.T) {
	start := time.Unix(3600, 0).UTC()
	in := sloSeriesInput{
		Objective: 0.99, Start: start, Step: 30 * time.Minute,
		Buckets:    []sloCounts{{100, 1}, {0, 0}, {100, 10}},
		WindowBase: sloCounts{1000, 0},
		WindowOut:  []sloCounts{{0, 0}, {0, 0}, {0, 0}},
		BurnBase:   sloCounts{100, 0},
		BurnOut:    []sloCounts{{50, 0}, {50, 0}, {100, 1}},
	}
	s := buildSLOSeries(in)
	if s.Step != 1800 || s.BurnWindow != 3600 {
		t.Fatalf("step %d burn window %d", s.Step, s.BurnWindow)
	}
	if len(s.SLI) != 2 || s.SLI[0] != [2]float64{float64(start.Unix() + 1800), 0.99} || s.SLI[1][1] != 0.9 {
		t.Fatalf("sli %v (an empty bucket is a gap)", s.SLI)
	}
	// Rolling hour: bucket 0 = 100 + 100 - 50 = 150 events, 1 bad -> (1/150)/0.01.
	if !near(s.Burn[0][1], 1/150.0/0.01) {
		t.Fatalf("burn %v", s.Burn)
	}
	// Window: 1000 + 100 + 0 + 100 = 1200, 11 bad -> 1 - 11 / 12.
	last := s.BudgetRemaining[len(s.BudgetRemaining)-1]
	if !near(last[1], 1-11.0/12) {
		t.Fatalf("budget %v", s.BudgetRemaining)
	}
	if len(s.Total) != 3 || s.Bad[2][1] != 10 {
		t.Fatalf("events %v %v", s.Total, s.Bad)
	}
	// A step longer than an hour: the burn series is per bucket.
	in.Step = 2 * time.Hour
	s = buildSLOSeries(in)
	if s.BurnWindow != 7200 || !near(s.Burn[1][1], 10) {
		t.Fatalf("coarse burn %d %v", s.BurnWindow, s.Burn)
	}
}

func TestSLODefinitionValidation(t *testing.T) {
	good := sloBody{Name: " Checkout availability ", Environment: "production", Service: "checkout", SLI: "availability", Objective: 0.999, WindowDays: 30, LatencyThresholdMS: 250}
	d, err := sloDefinition(good, false)
	if err != nil || d.Name != "Checkout availability" || d.Operation != "*" || d.LatencyThresholdMS != 0 {
		t.Fatalf("%+v %v", d, err)
	}
	mod := func(f func(*sloBody)) sloBody { b := good; f(&b); return b }
	bad := []sloBody{
		mod(func(b *sloBody) { b.Name = "" }),
		mod(func(b *sloBody) { b.Name = strings.Repeat("x", 101) }),
		mod(func(b *sloBody) { b.Name = "a\x00b" }),
		mod(func(b *sloBody) { b.Description = strings.Repeat("x", 501) }),
		mod(func(b *sloBody) { b.Environment = "" }),
		mod(func(b *sloBody) { b.Service = "" }),
		mod(func(b *sloBody) { b.Service = strings.Repeat("s", 129) }),
		mod(func(b *sloBody) { b.Operation = strings.Repeat("o", 129) }),
		mod(func(b *sloBody) { b.SLI = "throughput" }),
		mod(func(b *sloBody) { b.SLI = "latency"; b.LatencyThresholdMS = 300 }),
		mod(func(b *sloBody) { b.Objective = 0.5 }),
		mod(func(b *sloBody) { b.Objective = 1 }),
		mod(func(b *sloBody) { b.Objective = 0.99999999 }),
		mod(func(b *sloBody) { b.Objective = math.NaN() }),
		mod(func(b *sloBody) { b.WindowDays = 31 }),
	}
	for i, b := range bad {
		if _, err := sloDefinition(b, false); err == nil {
			t.Fatalf("case %d accepted: %+v", i, b)
		}
	}
	// Preview does not need a name.
	if _, err := sloDefinition(mod(func(b *sloBody) { b.Name = "" }), true); err != nil {
		t.Fatal(err)
	}
	lat, err := sloDefinition(mod(func(b *sloBody) { b.SLI = "latency"; b.LatencyThresholdMS = 250; b.Operation = "POST /orders" }), false)
	if err != nil || latencyBucketCount(lat) != 6 || lat.Operation != "POST /orders" {
		t.Fatalf("%+v %v", lat, err)
	}
	if latencyBucketCount(d) != 0 {
		t.Fatal("availability has no latency buckets")
	}
}

func TestSLOWindowEndExcludesTheMinuteInFlight(t *testing.T) {
	now := time.Date(2026, 10, 9, 12, 0, 30, 0, time.UTC)
	if got := sloWindowEnd(now); !got.Equal(time.Date(2026, 10, 9, 11, 59, 0, 0, time.UTC)) {
		t.Fatal(got)
	}
	if got := sloWindowEnd(now.Add(20 * time.Second)); !got.Equal(time.Date(2026, 10, 9, 12, 0, 0, 0, time.UTC)) {
		t.Fatal(got)
	}
}

func TestSLOWindowsSQLIsParameterized(t *testing.T) {
	q := sloWindowsSQL("$2", "$3")
	for _, want := range []string{"make_interval(secs => 300)", "make_interval(secs => 259200)", "m.tenant_id = s.tenant_id", "array_position($3::float8[]"} {
		if !strings.Contains(q, want) {
			t.Fatalf("missing %q", want)
		}
	}
}
