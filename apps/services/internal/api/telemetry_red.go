package api

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
	"github.com/nochaosio/nochaos/apps/services/internal/envs"
	"github.com/nochaosio/nochaos/apps/services/internal/redq"
	"github.com/nochaosio/nochaos/apps/services/internal/ttlcache"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

// Label names produced by the spanmetrics connector and stored by
// VictoriaMetrics with -opentelemetry.usePrometheusNaming
// (docs/architecture.md#consume-layer-and-red). The queries themselves come
// from package redq.
const (
	lService  = "service_name"
	lEnv      = "deployment_environment_name"
	lSpan     = "span_name"
	serverSel = redq.ServerSel
)

var ranges = map[string]time.Duration{
	"15m": 15 * time.Minute, "1h": time.Hour, "6h": 6 * time.Hour, "24h": 24 * time.Hour,
	"3d": 72 * time.Hour, "7d": 7 * 24 * time.Hour, "15d": 15 * 24 * time.Hour, "30d": 30 * 24 * time.Hour,
}

// promLabel escapes a value for a PromQL string literal.
func promLabel(v string) string {
	r := strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", `\n`)
	return `"` + r.Replace(v) + `"`
}

func (s *Server) parseRange(r *http.Request, tenant string) (string, time.Duration, error) {
	if s.parseRangeFn != nil {
		key, err := s.parseRangeFn(r, tenant)
		return key, ranges[key], err
	}
	key := r.URL.Query().Get("range")
	if key == "" {
		key = "1h"
	}
	d, ok := ranges[key]
	if !ok {
		return "", 0, fmt.Errorf("range must be one of 15m, 1h, 6h, 24h, 3d, 7d, 15d, 30d")
	}
	if t, err := s.store.Tenant(r.Context(), tenant); err == nil {
		if days := s.quota(r.Context(), t).Retention(edition.Metrics); days > 0 {
			if max := time.Duration(days) * 24 * time.Hour; d > max {
				return "", 0, fmt.Errorf("range exceeds the retention of your data (%d days)", days)
			}
		}
	}
	return key, d, nil
}

type promSample struct {
	Metric map[string]string `json:"metric"`
	Value  [2]any            `json:"value"`
	Values [][2]any          `json:"values"`
}

func sampleValue(v [2]any) float64 {
	s, _ := v[1].(string)
	f, err := strconv.ParseFloat(s, 64)
	if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
		return 0
	}
	return f
}

// query runs an instant (step == 0) or range query against the tenant's VictoriaMetrics.
func (s *Server) query(ctx context.Context, tenant, q string, at time.Time, rng, step time.Duration) ([]promSample, error) {
	return s.queryEnv(ctx, tenant, nil, q, at, rng, step)
}

// queryEnv is query restricted by the store to the environments of env (nil
// = all): what the metrics explorer and an environment-scoped MCP key run
// (mcp_guard.go).
func (s *Server) queryEnv(ctx context.Context, tenant string, env []string, q string, at time.Time, rng, step time.Duration) ([]promSample, error) {
	params := url.Values{"query": {q}}
	metricsEnvFilter(params, env)
	path := "/api/v1/query"
	if step > 0 {
		path = "/api/v1/query_range"
		params.Set("start", strconv.FormatInt(at.Add(-rng).Unix(), 10))
		params.Set("end", strconv.FormatInt(at.Unix(), 10))
		params.Set("step", strconv.FormatInt(int64(step.Seconds()), 10))
	} else {
		params.Set("time", strconv.FormatInt(at.Unix(), 10))
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.backendURL(backends.Metrics.Name, tenant)+path+"?"+params.Encode(), nil)
	if err != nil {
		return nil, err
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var body struct {
		Status string `json:"status"`
		Error  string `json:"error"`
		Data   struct {
			Result []promSample `json:"result"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return nil, err
	}
	if body.Status != "success" {
		return nil, fmt.Errorf("metrics query failed: %s", body.Error)
	}
	return body.Data.Result, nil
}

type queryJob struct {
	name   string
	q      string
	range_ bool
}

// runAll runs the queries in parallel and returns results by name.
func (s *Server) runAll(ctx context.Context, tenant string, jobs []queryJob, at time.Time, rng, step time.Duration) (map[string][]promSample, error) {
	out := map[string][]promSample{}
	var mu sync.Mutex
	var wg sync.WaitGroup
	var firstErr error
	for _, j := range jobs {
		wg.Add(1)
		go func(j queryJob) {
			defer wg.Done()
			st := time.Duration(0)
			if j.range_ {
				st = step
			}
			res, err := s.query(ctx, tenant, j.q, at, rng, st)
			mu.Lock()
			defer mu.Unlock()
			if err != nil && firstErr == nil {
				firstErr = err
			}
			out[j.name] = res
		}(j)
	}
	wg.Wait()
	return out, firstErr
}

// stepFor is the chart step for a range: about 60 points, never finer than
// the stored samples (a 15 s step over one sample a minute drew three zeros
// and a 4x spike, and rate() over it saw at most one sample).
func stepFor(rng time.Duration) time.Duration {
	st := rng / 60
	if st < redq.Resolution {
		st = redq.Resolution
	}
	return st.Truncate(time.Second)
}

type REDRow struct {
	Service     string  `json:"service"`
	Environment string  `json:"environment"`
	Endpoint    string  `json:"endpoint,omitempty"`
	RPS         float64 `json:"rps"`
	ErrorRate   float64 `json:"error_rate"` // 0..1
	// Totals over the range (rps and error_rate times its seconds), so a
	// reader such as an AI client over MCP does not have to derive them.
	Requests float64      `json:"requests"`
	Errors   float64      `json:"errors"`
	P50      float64      `json:"p50_ms"`
	P95      float64      `json:"p95_ms"`
	P99      float64      `json:"p99_ms"`
	Apdex    float64      `json:"apdex"`
	Spark    [][2]float64 `json:"spark,omitempty"`
}

// withTotals fills Requests and Errors from the averages over rng.
func withTotals(rows []REDRow, rng time.Duration) []REDRow {
	for i := range rows {
		rows[i].Requests = math.Round(rows[i].RPS*rng.Seconds()*100) / 100
		rows[i].Errors = math.Round(rows[i].RPS*rows[i].ErrorRate*rng.Seconds()*100) / 100
	}
	return rows
}

// zeroFill puts a count-based series (requests or errors per second) on
// every step of [at-rng, at]. With delta metrics a step without samples had
// no calls: that is 0, not "no data", and a chart cannot draw isolated
// points between gaps (a service with traffic looked empty). Ratios and
// percentiles are not filled: without calls they have no value.
func zeroFill(points [][2]float64, at time.Time, rng, step time.Duration) [][2]float64 {
	st := int64(step.Seconds())
	if st <= 0 {
		return points
	}
	vals := map[int64]float64{}
	for _, p := range points {
		vals[int64(p[0])] = p[1]
	}
	// Zeros go on the grid of the series itself: the backend answers at
	// start + k*step, and start (at - rng) is rarely a multiple of the step.
	// Filling at multiples of the step put a zero between every two real
	// points (a sawtooth on every chart).
	start := at.Add(-rng).Unix()
	if len(points) > 0 {
		off := ((int64(points[0][0])-start)%st + st) % st
		start += off
	}
	for t := start; t <= at.Unix(); t += st {
		if _, ok := vals[t]; !ok {
			vals[t] = 0
		}
	}
	out := make([][2]float64, 0, len(vals))
	for t, v := range vals {
		out = append(out, [2]float64{float64(t), v})
	}
	sort.Slice(out, func(i, j int) bool { return out[i][0] < out[j][0] })
	return out
}

// redQueries are the RED numbers of the window grouped by `by` (see redq).
func redQueries(by, sel string, window time.Duration) []queryJob {
	q := redq.Q{By: by, Sel: sel, Window: window}
	return []queryJob{
		{name: "rps", q: q.Rate()},
		{name: "err", q: q.Errors() + fmt.Sprintf(" / %d", int(window.Seconds()))},
		{name: "p50", q: q.Quantile(0.5)}, {name: "p95", q: q.Quantile(0.95)}, {name: "p99", q: q.Quantile(0.99)},
		{name: "apdex", q: q.Apdex()},
	}
}

// mergeRows joins the per-query results by the label key.
func mergeRows(res map[string][]promSample, key func(map[string]string) string, row func(map[string]string) REDRow) []REDRow {
	rows := map[string]*REDRow{}
	get := func(m map[string]string) *REDRow {
		k := key(m)
		if r, ok := rows[k]; ok {
			return r
		}
		r := row(m)
		rows[k] = &r
		return &r
	}
	for _, smp := range res["rps"] {
		get(smp.Metric).RPS = sampleValue(smp.Value)
	}
	errs := map[string]float64{}
	for _, smp := range res["err"] {
		errs[key(smp.Metric)] = sampleValue(smp.Value)
	}
	for k, r := range rows {
		if r.RPS > 0 {
			r.ErrorRate = errs[k] / r.RPS
		}
	}
	for name, set := range map[string]func(*REDRow, float64){
		"p50":   func(r *REDRow, v float64) { r.P50 = v },
		"p95":   func(r *REDRow, v float64) { r.P95 = v },
		"p99":   func(r *REDRow, v float64) { r.P99 = v },
		"apdex": func(r *REDRow, v float64) { r.Apdex = v },
	} {
		for _, smp := range res[name] {
			if r, ok := rows[key(smp.Metric)]; ok {
				set(r, sampleValue(smp.Value))
			}
		}
	}
	for _, smp := range res["spark"] {
		if r, ok := rows[key(smp.Metric)]; ok {
			for _, v := range smp.Values {
				ts, _ := v[0].(float64)
				r.Spark = append(r.Spark, [2]float64{ts, sampleValue(v)})
			}
		}
	}
	out := make([]REDRow, 0, len(rows))
	for _, r := range rows {
		out = append(out, *r)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].RPS > out[j].RPS })
	return out
}

func (s *Server) redServices(w http.ResponseWriter, r *http.Request, sess Session) {
	window, _, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	list, ok := queryEnvs(w, r)
	if !ok {
		return
	}
	key := sess.TenantID + "\x00" + window + "\x00" + envs.String(list)
	var body map[string]any
	if s.redCache != nil {
		body, err = s.redCache.Get(r.Context(), key)
	} else {
		body, err = s.loadREDServices(r.Context(), key)
	}
	if err != nil {
		s.backendError(w, "metrics", err)
		return
	}
	writeJSON(w, http.StatusOK, body)
}

// redCacheTTL is how long a RED services table is reused. The table runs 7
// histogram queries over the whole range in the tenant's VictoriaMetrics
// (about 1 s on busy tenants, issue #53) and the portal polls it every 30 s
// from every open tab: within the TTL, tabs, users and screens of the same
// account share one evaluation.
const redCacheTTL = 20 * time.Second

func newREDCache(s *Server) *ttlcache.Cache[map[string]any] {
	return ttlcache.New(ttlcache.Options[map[string]any]{TTL: redCacheTTL, MaxEntries: 2000, Load: s.loadREDServices})
}

// loadREDServices computes the RED table for key = tenant, range and
// environment joined by NUL (the range is already validated).
func (s *Server) loadREDServices(ctx context.Context, key string) (map[string]any, error) {
	parts := strings.SplitN(key, "\x00", 3)
	if len(parts) != 3 {
		return nil, fmt.Errorf("bad cache key")
	}
	tenant, window, env := parts[0], parts[1], parts[2]
	rng := ranges[window]
	by := lService + ", " + lEnv
	sel := withEnv(serverSel, envs.MustParse(env))
	jobs := redQueries(by, sel, rng)
	step := stepFor(rng)
	jobs = append(jobs, queryJob{name: "spark", range_: true, q: redq.Q{By: by, Sel: sel, Window: step}.Rate()})
	now := time.Now()
	res, err := s.runAll(ctx, tenant, jobs, now, rng, step)
	if err != nil {
		return nil, err
	}
	rowKey := func(m map[string]string) string { return m[lService] + "\x00" + m[lEnv] }
	rows := mergeRows(res, rowKey, func(m map[string]string) REDRow {
		return REDRow{Service: m[lService], Environment: m[lEnv]}
	})
	for i := range rows {
		rows[i].Spark = zeroFill(rows[i].Spark, now, rng, step)
	}
	return map[string]any{"range": window, "step_seconds": int(step.Seconds()), "services": withTotals(rows, rng)}, nil
}

type Series struct {
	Name   string       `json:"name"`
	Points [][2]float64 `json:"points"`
}

func (s *Server) redService(w http.ResponseWriter, r *http.Request, sess Session) {
	window, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	name := r.PathValue("name")
	sel := serverSel + "," + lService + "=" + promLabel(name)
	list, ok := queryEnvs(w, r)
	if !ok {
		return
	}
	sel += envSel(list)
	step := stepFor(rng)
	ts := redq.Q{By: lService, Sel: sel, Window: step}
	jobs := append(redQueries(lSpan, sel, rng),
		queryJob{name: "ts_rps", range_: true, q: ts.Rate()},
		queryJob{name: "ts_err", range_: true, q: ts.ErrorRatio()},
		queryJob{name: "ts_p50", range_: true, q: ts.Quantile(0.5)},
		queryJob{name: "ts_p95", range_: true, q: ts.Quantile(0.95)},
		queryJob{name: "ts_p99", range_: true, q: ts.Quantile(0.99)},
		queryJob{name: "ts_apdex", range_: true, q: ts.Apdex()},
		queryJob{name: "dist", q: redq.Q{Sel: sel, Window: rng}.Buckets()},
	)
	now := time.Now()
	res, err := s.runAll(r.Context(), sess.TenantID, jobs, now, rng, step)
	if err != nil {
		s.backendError(w, "metrics", err)
		return
	}
	series := map[string]Series{}
	for _, n := range []string{"rps", "err", "p50", "p95", "p99", "apdex"} {
		sr := Series{Name: n, Points: [][2]float64{}}
		for _, smp := range res["ts_"+n] {
			for _, v := range smp.Values {
				ts, _ := v[0].(float64)
				sr.Points = append(sr.Points, [2]float64{ts, sampleValue(v)})
			}
		}
		if n == "rps" {
			sr.Points = zeroFill(sr.Points, now, rng, step)
		}
		series[n] = sr
	}
	// The rows add up the selected environments: they carry the environment
	// when only one is selected.
	env := ""
	if len(list) == 1 {
		env = list[0]
	}
	endpoints := withTotals(mergeRows(res, func(m map[string]string) string { return m[lSpan] },
		func(m map[string]string) REDRow { return REDRow{Service: name, Environment: env, Endpoint: m[lSpan]} }), rng)
	writeJSON(w, http.StatusOK, map[string]any{
		"service": name, "range": window, "step_seconds": int(step.Seconds()),
		"series": series, "endpoints": endpoints, "distribution": distribution(res["dist"]),
	})
}

// Bucket is one bar of the latency distribution: requests between the
// previous bound and LE (milliseconds).
type Bucket struct {
	LE    float64 `json:"le"` // upper bound in ms; +Inf is reported as -1
	Count float64 `json:"count"`
}

// distBoundsMS are the bars of the latency distribution chart.
var distBoundsMS = []float64{5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000}

// distribution turns merged histogram buckets into the chart's bars. It
// reads explicit buckets (cumulative 'le') and exponential ones
// ('vmrange="lo...hi"' with a count per range, which VictoriaMetrics makes
// from OTLP exponential histograms); a range goes to the bar holding its
// upper bound.
func distribution(samples []promSample) []Bucket {
	bars := make([]float64, len(distBoundsMS)+1)
	bar := func(upper float64) int {
		for i, b := range distBoundsMS {
			if upper <= b*(1+1e-9) {
				return i
			}
		}
		return len(distBoundsMS)
	}
	type cb struct{ le, v float64 }
	var cum []cb
	for _, smp := range samples {
		v := sampleValue(smp.Value)
		if vr := smp.Metric["vmrange"]; vr != "" {
			parts := strings.SplitN(vr, "...", 2)
			if len(parts) != 2 {
				continue
			}
			hi, err := strconv.ParseFloat(parts[1], 64)
			if err != nil {
				continue
			}
			bars[bar(hi)] += v
			continue
		}
		le, err := strconv.ParseFloat(smp.Metric["le"], 64)
		if err != nil {
			continue // ParseFloat accepts "+Inf"
		}
		cum = append(cum, cb{le, v})
	}
	sort.Slice(cum, func(i, j int) bool { return cum[i].le < cum[j].le })
	prev := 0.0
	for _, c := range cum {
		n := c.v - prev
		prev = c.v
		if n < 0 {
			n = 0
		}
		bars[bar(c.le)] += n
	}
	out := make([]Bucket, 0, len(bars))
	for i, n := range bars {
		le := -1.0
		if i < len(distBoundsMS) {
			le = distBoundsMS[i]
		}
		out = append(out, Bucket{LE: le, Count: math.Round(n)})
	}
	return out
}

// redOverview powers the account overview: KPIs for the range, the same
// KPIs for the previous range (for deltas) and account-wide time series.
func (s *Server) redOverview(w http.ResponseWriter, r *http.Request, sess Session) {
	window, _, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	list, ok := queryEnvs(w, r)
	if !ok {
		return
	}
	key := sess.TenantID + "\x00" + window + "\x00" + envs.String(list)
	var out map[string]any
	if s.overviewCache != nil {
		out, err = s.overviewCache.Get(r.Context(), key)
	} else {
		out, err = s.loadREDOverview(r.Context(), key)
	}
	if err != nil {
		s.backendError(w, "metrics", err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// The Overview runs 14 queries (5 KPIs for the range and the one before it,
// 4 range series of histograms); on a busy tenant that took 0.6 to 1.9 s at
// p95 (2026-11-16), every 30 s from every open Overview. Samples are stored
// once a minute (redq.Resolution), so within redCacheTTL tabs, users and
// refreshes of the same account share one evaluation, like the services table.
func newOverviewCache(s *Server) *ttlcache.Cache[map[string]any] {
	return ttlcache.New(ttlcache.Options[map[string]any]{TTL: redCacheTTL, MaxEntries: 2000, Load: s.loadREDOverview})
}

// loadREDOverview computes the Overview for key = tenant, range and
// environment joined by NUL (the range is already validated).
func (s *Server) loadREDOverview(ctx context.Context, key string) (map[string]any, error) {
	parts := strings.SplitN(key, "\x00", 3)
	if len(parts) != 3 {
		return nil, fmt.Errorf("bad cache key")
	}
	tenant, window, env := parts[0], parts[1], parts[2]
	rng := ranges[window]
	step := stepFor(rng)
	sel := withEnv(serverSel, envs.MustParse(env))
	kpis := func(prefix string, offset time.Duration) []queryJob {
		q := redq.Q{Sel: sel, Window: rng, Offset: offset}
		return []queryJob{
			{name: prefix + "rps", q: q.Rate()},
			{name: prefix + "err", q: q.ErrorRatio()},
			{name: prefix + "p95", q: q.Quantile(0.95)},
			{name: prefix + "apdex", q: q.Apdex()},
			{name: prefix + "services", q: fmt.Sprintf(`count(%s > 0)`, redq.Q{By: lService, Sel: sel, Window: rng, Offset: offset}.Count())},
		}
	}
	jobs := append(kpis("cur_", 0), kpis("prev_", rng)...)
	ts := redq.Q{By: lService, Sel: sel, Window: step}
	jobs = append(jobs,
		queryJob{name: "ts_rps", range_: true, q: ts.Rate()},
		queryJob{name: "ts_err", range_: true, q: ts.Errors() + fmt.Sprintf(" / %d", int(step.Seconds()))},
		queryJob{name: "ts_p95", range_: true, q: redq.Q{Sel: sel, Window: step}.Quantile(0.95)},
		queryJob{name: "ts_p50", range_: true, q: redq.Q{Sel: sel, Window: step}.Quantile(0.5)},
	)
	now := time.Now()
	res, err := s.runAll(ctx, tenant, jobs, now, rng, step)
	if err != nil {
		return nil, err
	}
	one := func(n string) float64 {
		if len(res[n]) == 0 {
			return 0
		}
		return sampleValue(res[n][0].Value)
	}
	kpi := func(p string) map[string]float64 {
		return map[string]float64{"rps": one(p + "rps"), "error_rate": one(p + "err"), "p95_ms": one(p + "p95"), "apdex": one(p + "apdex"), "services": one(p + "services")}
	}
	series := func(n, label string, counts bool) []Series {
		out := []Series{}
		for _, smp := range res[n] {
			sr := Series{Name: smp.Metric[label], Points: [][2]float64{}}
			if label == "" {
				sr.Name = strings.TrimPrefix(n, "ts_")
			}
			for _, v := range smp.Values {
				ts, _ := v[0].(float64)
				sr.Points = append(sr.Points, [2]float64{ts, sampleValue(v)})
			}
			if counts {
				sr.Points = zeroFill(sr.Points, now, rng, step)
			}
			out = append(out, sr)
		}
		return out
	}
	return map[string]any{
		"range": window, "step_seconds": int(step.Seconds()),
		"current": kpi("cur_"), "previous": kpi("prev_"),
		"requests_by_service": topSeries(series("ts_rps", lService, true), overviewTopServices),
		"errors_by_service":   topSeries(series("ts_err", lService, true), overviewTopServices),
		"latency":             append(series("ts_p50", "", false), series("ts_p95", "", false)...),
	}, nil
}

// overviewTopServices is how many services the overview charts draw one by
// one; the rest are summed into one "other" series. A chart of a thousand
// stacked services is unreadable, and drawing whatever comes first hid the
// services that carry the traffic.
const overviewTopServices = 10

// topSeries keeps the n series with the largest total and sums the rest,
// point by point, into "other (k services)". Order: largest first.
func topSeries(list []Series, n int) []Series {
	if len(list) <= n {
		return list
	}
	total := func(s Series) float64 {
		t := 0.0
		for _, p := range s.Points {
			t += p[1]
		}
		return t
	}
	sorted := append([]Series(nil), list...)
	sort.SliceStable(sorted, func(i, j int) bool { return total(sorted[i]) > total(sorted[j]) })
	out := append([]Series(nil), sorted[:n]...)
	sums := map[float64]float64{}
	order := []float64{}
	for _, s := range sorted[n:] {
		for _, p := range s.Points {
			if _, ok := sums[p[0]]; !ok {
				order = append(order, p[0])
			}
			sums[p[0]] += p[1]
		}
	}
	sort.Float64s(order)
	other := Series{Name: fmt.Sprintf("other (%d services)", len(sorted)-n), Points: make([][2]float64, 0, len(order))}
	for _, ts := range order {
		other.Points = append(other.Points, [2]float64{ts, sums[ts]})
	}
	return append(out, other)
}
