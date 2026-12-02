package alerts

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
	"github.com/nochaosio/nochaos/apps/services/internal/llm"
	"github.com/nochaosio/nochaos/apps/services/internal/redq"
	"github.com/nochaosio/nochaos/apps/services/internal/rumstore"
	"github.com/nochaosio/nochaos/apps/services/internal/run"
)

// Evaluator runs a rule against the tenant's own backends. Every query is
// bounded by a timeout and only ever reaches the rule's tenant.
type Evaluator struct {
	HTTP *http.Client
	// URL resolves a tenant component base URL (backends.Component.URL in production).
	URL func(c backends.Component, tenant string) string
	// RUM answers real user monitoring rules from the sessions index. Nil
	// makes those rules evaluate to an error (the store is always wired in
	// the alerter and the API).
	RUM *rumstore.Store
	// HB answers heartbeat rules with the last ping. Nil makes those rules
	// evaluate to an error (wired in the alerter and the API).
	HB HeartbeatSource
	// Probes answers probe rules from the probe results. Nil makes those
	// rules evaluate to an error (wired in the alerter and the API).
	Probes ProbeSource
	// LLMPrices loads the account's price catalog for llm cost rules. Nil
	// prices with the built-in list only.
	LLMPrices func(ctx context.Context, tenant string) (llm.Catalog, error)
	// SLO answers slo rules with the SLO's burn-rate alerts. Nil makes those
	// rules evaluate to an error (wired in the alerter and the API).
	SLO SLOSource
}

// SLOSource evaluates an SLO's multiwindow burn-rate alerts for an slo rule
// (api.SLOAlerts in production, over the same code as the SLO pages; faked
// in tests). metric is page or ticket. The Result is the worst burn over its
// threshold among the alerts of that severity (fires at 1), no data without
// traffic in the SLO window, an error when the SLO no longer exists.
type SLOSource interface {
	EvaluateSLO(ctx context.Context, tenantID, sloID, metric string) Result
}

// ProbeSource is the results side of probe rules (probes.Store in
// production; faked in tests).
type ProbeSource interface {
	Consecutive(ctx context.Context, tenantID, id string) (failures int, last time.Time, ok bool, err error)
	Window(ctx context.Context, tenantID, id string, window time.Duration) (checks int, uptime float64, p95 *float64, err error)
}

// HeartbeatSource is the ping side of heartbeat rules (HeartbeatStore in
// production; faked in tests).
type HeartbeatSource interface {
	LastPing(ctx context.Context, ruleID string) (time.Time, bool, error)
}

func NewEvaluator() *Evaluator {
	return &Evaluator{
		HTTP: &http.Client{Timeout: 10 * time.Second, Transport: run.Transport(nil)},
		URL:  func(c backends.Component, tenant string) string { return c.URL(tenant) },
	}
}

func promString(v string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", `\n`).Replace(v) + `"`
}

// APMQuery builds the PromQL of an apm rule (exported for tests and the UI preview).
func APMQuery(r *Rule) string {
	sel := redq.ServerSel + `,service_name=` + promString(r.Config.Service)
	if r.Config.Operation != "" {
		sel += ",span_name=" + promString(r.Config.Operation)
	}
	if r.Environment != "" {
		sel += ",deployment_environment_name=" + promString(r.Environment)
	}
	// Same formulas as the portal (package redq): counts over the window,
	// so an alert and the screen it links to never disagree.
	q := redq.Q{Sel: sel, Window: time.Duration(r.WindowS) * time.Second}
	switch r.Config.Metric {
	case "error_rate":
		return q.ErrorRatio()
	case "latency_p95":
		return q.Quantile(0.95)
	case "latency_p99":
		return q.Quantile(0.99)
	case "throughput":
		return q.Rate() + " or vector(0)"
	case "apdex":
		return q.Apdex()
	}
	return ""
}

// LogsQuery wraps a LogsQL filter into a count over the window.
func LogsQuery(r *Rule) (string, error) {
	if strings.Contains(r.Config.Query, "|") {
		return "", errors.New("log alert queries are LogsQL filters: pipes are not allowed")
	}
	q := fmt.Sprintf("_time:%ds ", r.WindowS)
	if r.Environment != "" {
		q += `deployment.environment.name:=` + promString(r.Environment) + " "
	}
	return q + "(" + r.Config.Query + ") | stats count() as n", nil
}

// Evaluate returns the rule's current value. The value is the worst series
// for metrics rules (max for > and >=, min for < and <=).
func (e *Evaluator) Evaluate(ctx context.Context, r *Rule) Result {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	switch r.Kind {
	case KindAPM:
		return e.prom(ctx, r, APMQuery(r))
	case KindMetrics:
		return e.prom(ctx, r, r.Config.Query)
	case KindLogs:
		q, err := LogsQuery(r)
		if err != nil {
			return Result{Err: err}
		}
		return e.logs(ctx, r, q)
	case KindEvents:
		return e.events(ctx, r)
	case KindRUM:
		return e.rum(ctx, r)
	case KindHeartbeat:
		return e.heartbeat(ctx, r)
	case KindProbe:
		return e.probe(ctx, r)
	case KindLLM:
		return e.llm(ctx, r)
	case KindSLO:
		if e.SLO == nil {
			return Result{Err: errors.New("slo rules are not available")}
		}
		return e.SLO.EvaluateSLO(ctx, r.TenantID, r.Config.SLO, r.Config.Metric)
	}
	return Result{Err: fmt.Errorf("unknown kind %q", r.Kind)}
}

// heartbeat evaluates the silence: seconds since the last ping. Never pinged
// is "no data", so a freshly created heartbeat does not fire before the job
// it watches ran once.
func (e *Evaluator) heartbeat(ctx context.Context, r *Rule) Result {
	if e.HB == nil {
		return Result{Err: errors.New("heartbeat rules are not available")}
	}
	if !ValidID(r.ID) { // preview of an unsaved rule: nothing pinged yet
		return Result{}
	}
	at, ok, err := e.HB.LastPing(ctx, r.ID)
	if err != nil {
		return Result{Err: err}
	}
	if !ok {
		return Result{}
	}
	return Result{Value: time.Since(at).Seconds(), HasData: true}
}

// probe evaluates a probe rule. A probe that never ran (or was deleted) is
// "no data". failures is the current streak, so it clears on the first
// passed check; uptime and latency_p95 look at the window.
func (e *Evaluator) probe(ctx context.Context, r *Rule) Result {
	if e.Probes == nil {
		return Result{Err: errors.New("probe rules are not available")}
	}
	if r.Config.Metric == "failures" {
		n, _, ok, err := e.Probes.Consecutive(ctx, r.TenantID, r.Config.Probe)
		if err != nil || !ok {
			return Result{Err: err}
		}
		return Result{Value: float64(n), HasData: true}
	}
	checks, uptime, p95, err := e.Probes.Window(ctx, r.TenantID, r.Config.Probe, time.Duration(r.WindowS)*time.Second)
	if err != nil || checks == 0 {
		return Result{Err: err}
	}
	if r.Config.Metric == "uptime" {
		return Result{Value: uptime, HasData: true}
	}
	if p95 == nil {
		return Result{} // every check failed: no latency to judge
	}
	return Result{Value: *p95, HasData: true}
}

// rum evaluates a real user monitoring rule over the window: the p75 of a
// Web Vital (page views), or a session ratio. Fewer than minRUMSamples page
// views is "no data": a p75 of three visits means nothing.
const minRUMSamples = 5

func (e *Evaluator) rum(ctx context.Context, r *Rule) Result {
	if e.RUM == nil {
		return Result{Err: errors.New("rum rules are not available")}
	}
	now := time.Now().UTC()
	w := rumstore.Window{TenantID: r.TenantID, Environment: r.Environment, From: now.Add(-time.Duration(r.WindowS) * time.Second), To: now}
	switch r.Config.Metric {
	case "error_rate", "rage_rate":
		rates, err := e.RUM.Rates(ctx, w)
		if err != nil {
			return Result{Err: fmt.Errorf("sessions index: %w", err)}
		}
		if rates.Sessions == 0 {
			return Result{}
		}
		if r.Config.Metric == "error_rate" {
			return Result{Value: rates.ErrorRate, HasData: true}
		}
		return Result{Value: rates.RageRate, HasData: true}
	}
	name := strings.ToUpper(strings.TrimSuffix(r.Config.Metric, "_p75"))
	p75, n, err := e.RUM.VitalP75(ctx, w, name, r.Config.URL)
	if err != nil {
		return Result{Err: fmt.Errorf("sessions index: %w", err)}
	}
	if n < minRUMSamples {
		return Result{}
	}
	return Result{Value: p75, HasData: true}
}

type vector struct {
	Status string `json:"status"`
	Error  string `json:"error"`
	Data   struct {
		Result []struct {
			Value [2]any `json:"value"`
		} `json:"result"`
	} `json:"data"`
}

func (e *Evaluator) getVector(ctx context.Context, u string) (vector, error) {
	var v vector
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return v, err
	}
	resp, err := e.HTTP.Do(req)
	if err != nil {
		return v, fmt.Errorf("backend unreachable: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err := json.Unmarshal(body, &v); err != nil {
		return v, fmt.Errorf("backend answered %d: %s", resp.StatusCode, truncate(strings.TrimSpace(string(body)), 200))
	}
	if v.Status != "success" {
		return v, fmt.Errorf("query failed: %s", truncate(v.Error, 200))
	}
	return v, nil
}

func (e *Evaluator) reduce(r *Rule, v vector) Result {
	worst, found := 0.0, false
	for _, s := range v.Data.Result {
		str, _ := s.Value[1].(string)
		f, err := strconv.ParseFloat(str, 64)
		if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
			continue
		}
		low := r.Op == "<" || r.Op == "<="
		if !found || (low && f < worst) || (!low && f > worst) {
			worst, found = f, true
		}
	}
	return Result{Value: worst, HasData: found}
}

func (e *Evaluator) prom(ctx context.Context, r *Rule, q string) Result {
	u := e.URL(backends.Metrics, r.TenantID) + "/api/v1/query?" + url.Values{"query": {q}}.Encode()
	v, err := e.getVector(ctx, u)
	if err != nil {
		return Result{Err: err}
	}
	return e.reduce(r, v)
}

func (e *Evaluator) logs(ctx context.Context, r *Rule, q string) Result {
	u := e.URL(backends.Logs, r.TenantID) + "/select/logsql/stats_query?" + url.Values{"query": {q}, "time": {strconv.FormatInt(time.Now().Unix(), 10)}}.Encode()
	v, err := e.getVector(ctx, u)
	if err != nil {
		return Result{Err: err}
	}
	res := e.reduce(r, v)
	if !res.HasData {
		// A count with no matching logs is zero, not "no data".
		return Result{Value: 0, HasData: true}
	}
	return res
}

func (e *Evaluator) events(ctx context.Context, r *Rule) Result {
	where := []string{"timestamp >= now64(3) - INTERVAL {w:UInt32} SECOND"}
	params := url.Values{"param_w": {strconv.Itoa(r.WindowS)}, "default_format": {"JSON"}, "max_execution_time": {"10"}}
	if r.Environment != "" {
		where = append(where, "environment = {env:String}")
		params.Set("param_env", r.Environment)
	}
	if r.Config.EventType != "" {
		where = append(where, "event_type = {t:String}")
		params.Set("param_t", r.Config.EventType)
	}
	if r.Config.Search != "" {
		where = append(where, "positionCaseInsensitive(toJSONString(body), {q:String}) > 0")
		params.Set("param_q", r.Config.Search)
	}
	sql := "SELECT count() AS n FROM oop.events WHERE " + strings.Join(where, " AND ")
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, e.URL(backends.Events, r.TenantID)+"/?"+params.Encode(), strings.NewReader(sql))
	if err != nil {
		return Result{Err: err}
	}
	req.Header.Set("X-ClickHouse-User", "grafana")
	resp, err := e.HTTP.Do(req)
	if err != nil {
		return Result{Err: fmt.Errorf("events database unreachable: %w", err)}
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		return Result{Err: fmt.Errorf("events query failed: %s", truncate(strings.TrimSpace(string(body)), 200))}
	}
	var out struct {
		Data []struct {
			N json.Number `json:"n"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &out); err != nil || len(out.Data) != 1 {
		return Result{Err: errors.New("unexpected events answer")}
	}
	n, _ := out.Data[0].N.Float64()
	return Result{Value: n, HasData: true}
}

// llm evaluates an AI observability rule over the window from the tenant's
// spans. Counts and cost with no calls are zero; error rate and latency with
// no calls are "no data".
func (e *Evaluator) llm(ctx context.Context, r *Rule) Result {
	c := &llm.Client{HTTP: e.HTTP, URL: func(t string) string { return e.URL(backends.Traces, t) }}
	f := llm.Filter{Env: r.Environment, Service: r.Config.Service, Model: r.Config.Model}
	end := time.Now()
	start := end.Add(-time.Duration(r.WindowS) * time.Second)
	if r.Config.Metric == "latency_p95" {
		rows, err := c.Query(ctx, r.TenantID, llm.OverallLatencyQuery(f), start, end, 1)
		if err != nil {
			return Result{Err: fmt.Errorf("traces: %w", err)}
		}
		if len(rows) == 0 {
			return Result{}
		}
		v, err := strconv.ParseFloat(rows[0]["p95"], 64)
		if err != nil || math.IsNaN(v) {
			return Result{}
		}
		return Result{Value: v / 1e6, HasData: true}
	}
	rows, err := c.Query(ctx, r.TenantID, llm.CostQuery(f), start, end, 0)
	if err != nil {
		return Result{Err: fmt.Errorf("traces: %w", err)}
	}
	cat := llm.NewCatalog(nil)
	if r.Config.Metric == "cost" && e.LLMPrices != nil {
		if cat, err = e.LLMPrices(ctx, r.TenantID); err != nil {
			return Result{Err: fmt.Errorf("prices: %w", err)}
		}
	}
	cost, tokens, calls, errs := llm.PriceRows(cat, rows)
	switch r.Config.Metric {
	case "cost":
		return Result{Value: cost, HasData: true}
	case "tokens":
		return Result{Value: tokens.Total(), HasData: true}
	case "calls":
		return Result{Value: calls, HasData: true}
	case "error_rate":
		if calls == 0 {
			return Result{}
		}
		return Result{Value: errs / calls, HasData: true}
	}
	return Result{Err: fmt.Errorf("unknown llm metric %q", r.Config.Metric)}
}
