package api

import (
	"math"
	"time"
)

// SLO evaluation: pure functions over good/bad counts, so the math is unit
// tested without a database (analytics_slos.go reads the counts).
//
// Definitions:
//   - SLI = good / total over a window; bad = total - good.
//   - burn rate = (bad / total) / (1 - objective): 1 spends exactly the error
//     budget over the SLO window, 0 when there was no traffic.
//   - error budget remaining = 1 - bad / ((1 - objective) * total) over the
//     SLO window; negative once the budget is overspent.
//   - time to exhaustion = remaining * window / burn rate of the last hour.
//
// Approximations, all explicit in the API output:
//   - Windows are whole minutes ending at windowEnd (the minute in progress
//     and the one Flink may still be flushing are excluded), so a "5m" window
//     is the last five complete minutes, not a sliding 300 s.
//   - A window longer than the data seen so far (a new service or SLO, or the
//     platform's retention) holds only that data: the burn rate is computed
//     over it as is, and every alert says when its long window is partial;
//     coverage says which share of the SLO window has history.
//   - The latency SLI is exact because thresholds are histogram bounds.

// sloWindow is one burn-rate window.
type sloWindow struct {
	Key string
	D   time.Duration
}

// sloWindows are the burn-rate windows of the multiwindow alerts, shortest
// first; the SLO window itself is added as "window".
var sloWindows = []sloWindow{
	{"5m", 5 * time.Minute},
	{"30m", 30 * time.Minute},
	{"1h", time.Hour},
	{"2h", 2 * time.Hour},
	{"6h", 6 * time.Hour},
	{"1d", 24 * time.Hour},
	{"3d", 72 * time.Hour},
}

const sloWindowKey = "window"

// sloAlertRule is one multiwindow, multi-burn-rate alert of the Google SRE
// workbook (chapter 5, table 5-8): it fires when both the long and the short
// window burn at least Factor. The factors are the workbook's for a 30-day
// SLO, where they mean "this share of the budget spent in the long window":
// 2% in 1 h (14.4), 5% in 6 h (6), 10% in 1 d (3) and 10% in 3 d (1).
type sloAlertRule struct {
	Name     string
	Severity string // page or ticket
	Long     string
	Short    string
	Factor   float64
	Budget   float64 // share of the budget the factor stands for
}

var sloAlertRules = []sloAlertRule{
	{"page_fast", "page", "1h", "5m", 14.4, 0.02},
	{"page_slow", "page", "6h", "30m", 6, 0.05},
	{"ticket_fast", "ticket", "1d", "2h", 3, 0.10},
	{"ticket_slow", "ticket", "3d", "6h", 1, 0.10},
}

// scaledFactor keeps the budget share an alert stands for on another SLO
// window: the factor is budget * window / long window, so on a 7-day SLO
// page_fast fires at 3.36 (2% of a 7-day budget in an hour). It never goes
// below 1: a burn rate under 1 does not exhaust the budget, so it should not
// raise anything.
func scaledFactor(r sloAlertRule, windowDays int) float64 {
	return math.Max(1, r.Factor*float64(windowDays)/30)
}

func sloWindowDuration(key string) time.Duration {
	for _, w := range sloWindows {
		if w.Key == key {
			return w.D
		}
	}
	return 0
}

// sloCounts are the events of a window.
type sloCounts struct {
	Total int64
	Bad   int64
}

func (c sloCounts) add(o sloCounts) sloCounts {
	return sloCounts{c.Total + o.Total, c.Bad + o.Bad}
}

func (c sloCounts) sub(o sloCounts) sloCounts {
	return sloCounts{c.Total - o.Total, c.Bad - o.Bad}
}

// sli is good / total, ok false without traffic.
func (c sloCounts) sli() (float64, bool) {
	if c.Total <= 0 {
		return 0, false
	}
	bad := clampCount(c.Bad, c.Total)
	return float64(c.Total-bad) / float64(c.Total), true
}

func clampCount(bad, total int64) int64 {
	if bad < 0 {
		return 0
	}
	if bad > total {
		return total
	}
	return bad
}

// burnRate is the error rate over the allowed error rate; 0 without traffic.
func burnRate(c sloCounts, objective float64) float64 {
	if c.Total <= 0 || objective >= 1 {
		return 0
	}
	return float64(clampCount(c.Bad, c.Total)) / float64(c.Total) / (1 - objective)
}

// budgetRemaining is 1 - bad / allowed bad; 1 without traffic.
func budgetRemaining(c sloCounts, objective float64) float64 {
	if c.Total <= 0 || objective >= 1 {
		return 1
	}
	return 1 - float64(clampCount(c.Bad, c.Total))/((1-objective)*float64(c.Total))
}

// sloInput is what the database gives for one SLO.
type sloInput struct {
	Objective  float64
	WindowDays int
	WindowEnd  time.Time
	Windows    map[string]sloCounts // sloWindows keys and "window"
	DataSince  *time.Time           // first minute with data inside the SLO window
	LastData   *time.Time           // last minute with data inside the SLO window
}

// SLO states, most urgent first after no_data.
const (
	sloNoData    = "no_data"
	sloExhausted = "exhausted"
	sloBreaching = "breaching"
	sloWarning   = "warning"
	sloOK        = "ok"
)

// SLOAlert is the state of one multiwindow alert.
type SLOAlert struct {
	Name        string  `json:"name"`
	Severity    string  `json:"severity"`
	LongWindow  string  `json:"long_window"`
	ShortWindow string  `json:"short_window"`
	Threshold   float64 `json:"threshold"`
	LongBurn    float64 `json:"long_burn"`
	ShortBurn   float64 `json:"short_burn"`
	Firing      bool    `json:"firing"`
	// Partial: the long window reaches before the first data, so the burn
	// rate is over less time than the alert assumes (it fires sooner).
	Partial bool `json:"partial"`
}

// SLOStatus is the evaluation of an SLO at WindowEnd.
type SLOStatus struct {
	State  string   `json:"state"`
	SLI    *float64 `json:"sli"` // null without traffic
	Total  int64    `json:"total"`
	Good   int64    `json:"good"`
	Bad    int64    `json:"bad"`
	Budget float64  `json:"error_budget_remaining"` // fraction, negative when overspent
	// BudgetConsumed is 1 - remaining.
	BudgetConsumed float64            `json:"budget_consumed"`
	BurnRates      map[string]float64 `json:"burn_rates"`
	Alerts         []SLOAlert         `json:"alerts"`
	// TimeToExhaustion at the burn rate of the last hour, in seconds; null
	// when nothing burns, 0 when the budget is already spent.
	TimeToExhaustion *float64   `json:"time_to_exhaustion_s"`
	Coverage         float64    `json:"coverage"` // share of the SLO window with history
	DataSince        *time.Time `json:"data_since"`
	LastData         *time.Time `json:"last_data"`
	WindowStart      time.Time  `json:"window_start"`
	WindowEnd        time.Time  `json:"window_end"`
}

// evaluateSLO computes the status from window counts.
func evaluateSLO(in sloInput) SLOStatus {
	window := time.Duration(in.WindowDays) * 24 * time.Hour
	w := in.Windows[sloWindowKey]
	st := SLOStatus{
		Total: w.Total, Bad: clampCount(w.Bad, w.Total), BurnRates: map[string]float64{}, Alerts: []SLOAlert{},
		DataSince: in.DataSince, LastData: in.LastData, WindowStart: in.WindowEnd.Add(-window), WindowEnd: in.WindowEnd,
	}
	st.Good = st.Total - st.Bad
	for _, sw := range sloWindows {
		st.BurnRates[sw.Key] = round6(burnRate(in.Windows[sw.Key], in.Objective))
	}
	st.BurnRates[sloWindowKey] = round6(burnRate(w, in.Objective))
	if in.DataSince != nil && window > 0 {
		st.Coverage = round6(math.Min(1, math.Max(0, float64(in.WindowEnd.Sub(*in.DataSince))/float64(window))))
	}
	if w.Total <= 0 {
		// Never healthy without traffic: an idle service tells nothing about its objective.
		st.State = sloNoData
		st.Budget = 1
		return st
	}
	sli, _ := w.sli()
	sli = round6(sli)
	st.SLI = &sli
	st.Budget = round6(budgetRemaining(w, in.Objective))
	st.BudgetConsumed = round6(1 - st.Budget)

	page, ticket := false, false
	for _, r := range sloAlertRules {
		a := SLOAlert{
			Name: r.Name, Severity: r.Severity, LongWindow: r.Long, ShortWindow: r.Short,
			Threshold: round6(scaledFactor(r, in.WindowDays)),
			LongBurn:  st.BurnRates[r.Long], ShortBurn: st.BurnRates[r.Short],
		}
		a.Firing = a.LongBurn >= a.Threshold && a.ShortBurn >= a.Threshold
		a.Partial = in.DataSince == nil || in.DataSince.After(in.WindowEnd.Add(-sloWindowDuration(r.Long)))
		if a.Firing {
			if r.Severity == "page" {
				page = true
			} else {
				ticket = true
			}
		}
		st.Alerts = append(st.Alerts, a)
	}

	burn1h := burnRate(in.Windows["1h"], in.Objective)
	switch {
	case st.Budget <= 0:
		zero := 0.0
		st.TimeToExhaustion = &zero
	case burn1h > 0:
		t := math.Round(st.Budget * window.Seconds() / burn1h)
		st.TimeToExhaustion = &t
	}

	switch {
	case st.Budget <= 0:
		st.State = sloExhausted
	case page:
		st.State = sloBreaching
	case ticket:
		st.State = sloWarning
	default:
		st.State = sloOK
	}
	return st
}

// round6 keeps JSON short and stable; NaN and Inf never reach the client.
func round6(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return math.Round(v*1e6) / 1e6
}

// sloSteps are the chart resolutions; each divides an hour or a day, so the
// rolling windows of the series move by whole buckets.
var sloSteps = []time.Duration{
	time.Minute, 2 * time.Minute, 5 * time.Minute, 10 * time.Minute, 15 * time.Minute, 30 * time.Minute,
	time.Hour, 2 * time.Hour, 3 * time.Hour, 6 * time.Hour, 12 * time.Hour, 24 * time.Hour,
}

// sloStep picks the finest step that keeps a range under maxPoints buckets.
func sloStep(rng time.Duration, maxPoints int) time.Duration {
	for _, s := range sloSteps {
		if int(rng/s) <= maxPoints {
			return s
		}
	}
	return sloSteps[len(sloSteps)-1]
}

// rollingCounts returns, for each bucket i, the counts of the window that
// ends with it: base (the window before the first bucket) plus what entered
// minus what left. enter[i] is bucket i, leave[i] the bucket one window
// earlier; both have the same length.
func rollingCounts(base sloCounts, enter, leave []sloCounts) []sloCounts {
	out := make([]sloCounts, len(enter))
	cur := base
	for i := range enter {
		cur = cur.add(enter[i])
		if i < len(leave) {
			cur = cur.sub(leave[i])
		}
		if cur.Total < 0 { // rows deleted under us by retention: never negative
			cur = sloCounts{}
		}
		out[i] = cur
	}
	return out
}

// SLOSeries are the detail charts, one point per bucket end (unix seconds).
type SLOSeries struct {
	Step int64 `json:"step_s"`
	// BurnWindow is the window of the burn-rate series: 1 h, or the step
	// when the step is longer than an hour.
	BurnWindow      int64        `json:"burn_window_s"`
	SLI             [][2]float64 `json:"sli"`
	Burn            [][2]float64 `json:"burn_rate"`
	BudgetRemaining [][2]float64 `json:"budget_remaining"`
	Total           [][2]float64 `json:"total"`
	Bad             [][2]float64 `json:"bad"`
}

// sloSeriesInput holds the bucket counts the series are built from.
type sloSeriesInput struct {
	Objective  float64
	Start      time.Time // start of the first bucket
	Step       time.Duration
	Buckets    []sloCounts // [Start, Start+n*Step)
	WindowBase sloCounts   // SLO window before Start
	WindowOut  []sloCounts // buckets one SLO window earlier
	BurnBase   sloCounts   // hour before Start (when Step <= 1 h)
	BurnOut    []sloCounts // buckets one hour earlier (when Step <= 1 h)
}

// buildSLOSeries turns bucket counts into the detail charts. Buckets without
// traffic have no SLI point (a gap, not 100%).
func buildSLOSeries(in sloSeriesInput) SLOSeries {
	out := SLOSeries{Step: int64(in.Step.Seconds()), SLI: [][2]float64{}, Burn: [][2]float64{}, BudgetRemaining: [][2]float64{}, Total: [][2]float64{}, Bad: [][2]float64{}}
	rollingBurn := in.Step <= time.Hour && time.Hour%in.Step == 0
	out.BurnWindow = int64(time.Hour.Seconds())
	if !rollingBurn {
		out.BurnWindow = out.Step
	}
	win := rollingCounts(in.WindowBase, in.Buckets, in.WindowOut)
	var hour []sloCounts
	if rollingBurn {
		hour = rollingCounts(in.BurnBase, in.Buckets, in.BurnOut)
	}
	for i, b := range in.Buckets {
		t := float64(in.Start.Add(time.Duration(i+1) * in.Step).Unix())
		out.Total = append(out.Total, [2]float64{t, float64(b.Total)})
		out.Bad = append(out.Bad, [2]float64{t, float64(clampCount(b.Bad, b.Total))})
		if v, ok := b.sli(); ok {
			out.SLI = append(out.SLI, [2]float64{t, round6(v)})
		}
		bc := b
		if rollingBurn {
			bc = hour[i]
		}
		if bc.Total > 0 {
			out.Burn = append(out.Burn, [2]float64{t, round6(burnRate(bc, in.Objective))})
		}
		if win[i].Total > 0 {
			out.BudgetRemaining = append(out.BudgetRemaining, [2]float64{t, round6(budgetRemaining(win[i], in.Objective))})
		}
	}
	return out
}
