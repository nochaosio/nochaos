package llm

import (
	"math"
	"sort"
	"time"
)

// Group is one row of a breakdown (a model, a service, an operation, a team).
type Group struct {
	Key      string  `json:"key"`
	Provider string  `json:"provider,omitempty"`
	Calls    float64 `json:"calls"`
	Errors   float64 `json:"errors"`
	Tokens   Tokens  `json:"tokens"`
	CostUSD  float64 `json:"cost_usd"`
	// Unpriced counts the calls of models missing from the catalog: their
	// tokens are counted, their cost is not.
	Unpriced float64 `json:"unpriced_calls"`
	AvgMs    float64 `json:"avg_ms"`
	P50Ms    float64 `json:"p50_ms,omitempty"`
	P95Ms    float64 `json:"p95_ms,omitempty"`
	durNs    float64
}

func (g *Group) add(calls, errs, dur float64, t Tokens, cost float64, priced bool) {
	g.Calls += calls
	g.Errors += errs
	g.durNs += dur
	g.Tokens.Add(t)
	if priced {
		g.CostUSD += cost
	} else {
		g.Unpriced += calls
	}
}

func (g *Group) finish() {
	if g.Calls > 0 {
		g.AvgMs = g.durNs / g.Calls / 1e6
	}
}

// Totals sums a whole window.
type Totals struct {
	Calls     float64 `json:"calls"`
	Errors    float64 `json:"errors"`
	ErrorRate float64 `json:"error_rate"`
	Tokens    Tokens  `json:"tokens"`
	CostUSD   float64 `json:"cost_usd"`
	// CacheRatio is the share of input tokens read from the prompt cache.
	CacheRatio float64 `json:"cache_ratio"`
	Unpriced   float64 `json:"unpriced_calls"`
	AvgMs      float64 `json:"avg_ms"`
	P50Ms      float64 `json:"p50_ms"`
	P95Ms      float64 `json:"p95_ms"`
	P99Ms      float64 `json:"p99_ms"`
	// CostPerCall is the average cost of a priced call.
	CostPerCall float64 `json:"cost_per_call"`
	// AgentRuns and ToolCalls count the agent steps and tool executions,
	// which are not model calls.
	AgentRuns float64 `json:"agent_runs"`
	ToolCalls float64 `json:"tool_calls"`
}

// ContentCapture is a service that records prompts or completions in spans.
type ContentCapture struct {
	Service string  `json:"service"`
	Spans   float64 `json:"spans"`
	Calls   float64 `json:"calls"`
}

// Overview is the AI observability screen.
type Overview struct {
	Totals      Totals           `json:"totals"`
	Models      []Group          `json:"models"`
	Services    []Group          `json:"services"`
	Operations  []Group          `json:"operations"`
	Attribution []Group          `json:"attribution"`
	Unpriced    []string         `json:"unpriced_models"`
	Content     []ContentCapture `json:"content_capture"`
	Advice      []Advice         `json:"advice"`
}

func sorted(m map[string]*Group) []Group {
	out := make([]Group, 0, len(m))
	for _, g := range m {
		g.finish()
		out = append(out, *g)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].CostUSD != out[j].CostUSD {
			return out[i].CostUSD > out[j].CostUSD
		}
		if out[i].Calls != out[j].Calls {
			return out[i].Calls > out[j].Calls
		}
		return out[i].Key < out[j].Key
	})
	return out
}

func bump(m map[string]*Group, key string) *Group {
	g, ok := m[key]
	if !ok {
		g = &Group{Key: key}
		m[key] = g
	}
	return g
}

// BuildOverview prices the breakdown rows and the latency rows, and runs the
// advisor over a window of length window.
func BuildOverview(cat Catalog, breakdown, latency []Row, overall Row, attribution string, window time.Duration) Overview {
	models, services, ops, teams := map[string]*Group{}, map[string]*Group{}, map[string]*Group{}, map[string]*Group{}
	content := map[string]*ContentCapture{}
	unpriced := map[string]bool{}
	var tot Totals
	var durNs float64
	// usage feeds the advisor: per service, operation and model.
	usage := map[[3]string]*Group{}
	for _, r := range breakdown {
		calls, errs, dur := num(r, "calls"), num(r, "errors"), num(r, "dur_ns")
		if op := r[fOperation]; !IsModelCall(op) {
			bump(ops, op).add(calls, errs, dur, Tokens{}, 0, true)
			if op == "execute_tool" {
				tot.ToolCalls += calls
			} else {
				tot.AgentRuns += calls
			}
			continue
		}
		t := tokensOf(r)
		model := modelOf(r)
		p, priced := cat.Lookup(model)
		cost := 0.0
		if priced {
			cost = p.Cost(t)
		} else if model != "" {
			unpriced[model] = true
		}
		prov := providerOf(r)
		if prov == "" && priced {
			prov = p.Provider
		}
		key := model
		if key == "" {
			key = "(no model)"
		}
		mg := bump(models, key)
		mg.Provider = prov
		mg.add(calls, errs, dur, t, cost, priced)
		svc := r[fService]
		if svc == "" {
			svc = "(no service)"
		}
		bump(services, svc).add(calls, errs, dur, t, cost, priced)
		op := r[fOperation]
		if op == "" {
			op = "(unknown)"
		}
		bump(ops, op).add(calls, errs, dur, t, cost, priced)
		if attribution != "" {
			who := r[attribution]
			if who == "" {
				who = "(not set)"
			}
			bump(teams, who).add(calls, errs, dur, t, cost, priced)
		}
		if n := num(r, "content"); n > 0 {
			c, ok := content[svc]
			if !ok {
				c = &ContentCapture{Service: svc}
				content[svc] = c
			}
			c.Spans += n
		}
		uk := [3]string{svc, op, key}
		ug, ok := usage[uk]
		if !ok {
			ug = &Group{Key: key, Provider: prov}
			usage[uk] = ug
		}
		ug.add(calls, errs, dur, t, cost, priced)

		tot.Calls += calls
		tot.Errors += errs
		tot.Tokens.Add(t)
		durNs += dur
		if priced {
			tot.CostUSD += cost
		} else {
			tot.Unpriced += calls
		}
	}
	for svc, c := range content {
		c.Calls = services[svc].Calls
	}
	for _, r := range latency {
		key := modelOf(r)
		if key == "" {
			key = "(no model)"
		}
		if g, ok := models[key]; ok {
			g.P50Ms = num(r, "p50") / 1e6
			g.P95Ms = num(r, "p95") / 1e6
		}
	}
	if tot.Calls > 0 {
		tot.ErrorRate = tot.Errors / tot.Calls
		tot.AvgMs = durNs / tot.Calls / 1e6
	}
	if priced := tot.Calls - tot.Unpriced; priced > 0 {
		tot.CostPerCall = tot.CostUSD / priced
	}
	if tot.Tokens.Input > 0 {
		tot.CacheRatio = math.Min(1, tot.Tokens.CacheRead/tot.Tokens.Input)
	}
	if overall != nil {
		tot.P50Ms, tot.P95Ms, tot.P99Ms = num(overall, "p50")/1e6, num(overall, "p95")/1e6, num(overall, "p99")/1e6
	}
	ov := Overview{
		Totals: tot, Models: sorted(models), Services: sorted(services), Operations: sorted(ops), Attribution: sorted(teams),
		Unpriced: []string{}, Content: []ContentCapture{},
	}
	for m := range unpriced {
		ov.Unpriced = append(ov.Unpriced, m)
	}
	sort.Strings(ov.Unpriced)
	for _, c := range content {
		ov.Content = append(ov.Content, *c)
	}
	sort.Slice(ov.Content, func(i, j int) bool { return ov.Content[i].Spans > ov.Content[j].Spans })
	ov.Advice = advise(cat, usage, window)
	return ov
}

// OverallLatencyQuery computes the latency percentiles of every call.
func OverallLatencyQuery(f Filter) string {
	return f.models() + " | stats quantile(0.5, duration) p50, quantile(0.95, duration) p95, quantile(0.99, duration) p99"
}

// Point is one sample of a series: [unix seconds, value].
type Point [2]float64

// Series is one line of a chart.
type Series struct {
	Name   string  `json:"name"`
	Points []Point `json:"points"`
}

// Timeline is cost, calls and tokens over time.
type Timeline struct {
	StepS  int64    `json:"step_s"`
	Cost   []Series `json:"cost"`   // per model, the most expensive first, the rest as "other"
	Calls  []Series `json:"calls"`  // calls and errors
	Tokens []Series `json:"tokens"` // input and output
}

const maxSeries = 6

// BuildTimeline prices the series rows (grouped by _time and model).
func BuildTimeline(cat Catalog, rows []Row, step time.Duration) Timeline {
	type bucket struct{ cost, calls, errs, in, out float64 }
	perModel := map[string]map[int64]float64{}
	modelCost := map[string]float64{}
	buckets := map[int64]*bucket{}
	for _, r := range rows {
		ts, err := time.Parse(time.RFC3339Nano, r["_time"])
		if err != nil {
			continue
		}
		t := ts.Unix()
		tk := tokensOf(r)
		b, ok := buckets[t]
		if !ok {
			b = &bucket{}
			buckets[t] = b
		}
		b.calls += num(r, "calls")
		b.errs += num(r, "errors")
		b.in += tk.Input
		b.out += tk.Output
		model := modelOf(r)
		if p, ok := cat.Lookup(model); ok {
			c := p.Cost(tk)
			b.cost += c
			if perModel[model] == nil {
				perModel[model] = map[int64]float64{}
			}
			perModel[model][t] += c
			modelCost[model] += c
		}
	}
	times := make([]int64, 0, len(buckets))
	for t := range buckets {
		times = append(times, t)
	}
	sort.Slice(times, func(i, j int) bool { return times[i] < times[j] })
	names := make([]string, 0, len(modelCost))
	for m := range modelCost {
		names = append(names, m)
	}
	sort.Slice(names, func(i, j int) bool { return modelCost[names[i]] > modelCost[names[j]] })
	tl := Timeline{StepS: int64(step / time.Second), Cost: []Series{}}
	other := map[int64]float64{}
	for i, m := range names {
		if i >= maxSeries {
			for t, v := range perModel[m] {
				other[t] += v
			}
			continue
		}
		s := Series{Name: m}
		for _, t := range times {
			s.Points = append(s.Points, Point{float64(t), perModel[m][t]})
		}
		tl.Cost = append(tl.Cost, s)
	}
	if len(other) > 0 {
		s := Series{Name: "other"}
		for _, t := range times {
			s.Points = append(s.Points, Point{float64(t), other[t]})
		}
		tl.Cost = append(tl.Cost, s)
	}
	calls, errs, in, out := Series{Name: "calls"}, Series{Name: "errors"}, Series{Name: "input"}, Series{Name: "output"}
	for _, t := range times {
		b := buckets[t]
		calls.Points = append(calls.Points, Point{float64(t), b.calls})
		errs.Points = append(errs.Points, Point{float64(t), b.errs})
		in.Points = append(in.Points, Point{float64(t), b.in})
		out.Points = append(out.Points, Point{float64(t), b.out})
	}
	tl.Calls = []Series{calls, errs}
	tl.Tokens = []Series{in, out}
	return tl
}

// Step picks the bucket of a timeline for a range: about 60 to 120 points.
func Step(rng time.Duration) (time.Duration, string) {
	switch {
	case rng <= 15*time.Minute:
		return 15 * time.Second, "15s"
	case rng <= time.Hour:
		return time.Minute, "1m"
	case rng <= 6*time.Hour:
		return 5 * time.Minute, "5m"
	case rng <= 24*time.Hour:
		return 15 * time.Minute, "15m"
	case rng <= 3*24*time.Hour:
		return time.Hour, "1h"
	case rng <= 7*24*time.Hour:
		return 2 * time.Hour, "2h"
	case rng <= 15*24*time.Hour:
		return 6 * time.Hour, "6h"
	}
	return 12 * time.Hour, "12h"
}

// PriceRows totals the cost of CostQuery rows.
func PriceRows(cat Catalog, rows []Row) (cost float64, tokens Tokens, calls, errors float64) {
	for _, r := range rows {
		t := tokensOf(r)
		tokens.Add(t)
		calls += num(r, "calls")
		errors += num(r, "errors")
		if p, ok := cat.Lookup(modelOf(r)); ok {
			cost += p.Cost(t)
		}
	}
	return
}
