package api

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
	"github.com/nochaosio/nochaos/apps/services/internal/envs"
	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/redq"
)

// Correlation between the three signals, keyed by what the application
// already shares: the trace id on log records (OTLP LogRecord.trace_id, or a
// trace_id / traceId / trace.id attribute written by a logging library) and
// the service, endpoint and moment on the RED metrics.
//
//	GET /api/traces/{id}/logs            log lines of one trace (trace -> logs)
//	GET /api/traces/{id}/metrics         RED of each service of the trace at that moment (trace -> metrics)
//	GET /api/red/services/{name}/logs    a service's recent logs with their trace ids (metrics -> logs -> traces)
//
// The metrics -> traces direction is GET /api/traces/search with start/end.

// traceIDFields are the log fields that can carry a trace id. VictoriaLogs
// stores OTLP's LogRecord.trace_id as trace_id; the others are what
// logback/log4j MDC, pino, zap and ECS-style JSON loggers write.
var traceIDFields = []string{"trace_id", "traceId", "traceID", "trace.id"}

// spanIDFields are the matching span id fields.
var spanIDFields = []string{"span_id", "spanId", "spanID", "span.id"}

const (
	traceLogsMax     = 500
	traceLogsPadding = 2 * time.Minute // clock skew between the app's log and span timestamps
	serviceLogsMax   = 200
	traceMetricsSvcs = 8
	traceMetricsSpan = 30 * time.Minute // chart window on each side of the trace
	traceMetricsStat = 10 * time.Minute // window of the numbers compared with the span
)

// CorrelatedLog is one log line, normalised across logging libraries.
type CorrelatedLog struct {
	Time     string            `json:"time"`
	Severity string            `json:"severity"`
	Service  string            `json:"service"`
	TraceID  string            `json:"trace_id,omitempty"`
	SpanID   string            `json:"span_id,omitempty"`
	Message  string            `json:"message"`
	Fields   map[string]string `json:"fields,omitempty"`
}

// hiddenLogFields never reach the customer (internal) or are already shown.
var hiddenLogFields = map[string]bool{
	"_msg": true, "_time": true, "_stream": true, "_stream_id": true, "tenant.id": true,
	"severity": true, "level": true, "severity_text": true, "severity_number": true, "service.name": true,
}

func firstField(row map[string]string, names ...string) string {
	for _, n := range names {
		if v := row[n]; v != "" {
			return v
		}
	}
	return ""
}

func normaliseLog(row map[string]string) CorrelatedLog {
	l := CorrelatedLog{
		Time:     row["_time"],
		Severity: strings.ToUpper(firstField(row, "severity_text", "severity", "level")),
		Service:  row["service.name"],
		TraceID:  strings.ToLower(firstField(row, traceIDFields...)),
		SpanID:   strings.ToLower(firstField(row, spanIDFields...)),
		Message:  row["_msg"],
		Fields:   map[string]string{},
	}
	skip := map[string]bool{}
	for _, f := range traceIDFields {
		skip[f] = true
	}
	for _, f := range spanIDFields {
		skip[f] = true
	}
	for k, v := range row {
		if !hiddenLogFields[k] && !skip[k] && v != "" {
			l.Fields[k] = v
		}
	}
	if len(l.Fields) == 0 {
		l.Fields = nil
	}
	return l
}

// logsQLString quotes a value for a LogsQL exact filter.
func logsQLString(v string) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func logsQLField(name string) string {
	if strings.ContainsAny(name, ".-") {
		return logsQLString(name)
	}
	return name
}

// traceFilter matches a log carrying the trace id in any known field.
func traceFilter(id string) string {
	id = strings.ToLower(id)
	parts := make([]string, 0, len(traceIDFields)*2)
	for _, f := range traceIDFields {
		parts = append(parts, logsQLField(f)+":="+logsQLString(id))
	}
	// Some loggers write the id upper-case.
	if up := strings.ToUpper(id); up != id {
		for _, f := range traceIDFields {
			parts = append(parts, logsQLField(f)+":="+logsQLString(up))
		}
	}
	return "(" + strings.Join(parts, " OR ") + ")"
}

// logsSelect runs a LogsQL query over [start, end] and returns at most limit rows.
func (s *Server) logsSelect(ctx context.Context, tenant, q string, start, end time.Time, limit int) ([]map[string]string, error) {
	params := url.Values{"query": {q}, "limit": {strconv.Itoa(limit)},
		"start": {start.UTC().Format(time.RFC3339Nano)}, "end": {end.UTC().Format(time.RFC3339Nano)}}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.backendURL(backends.Logs.Name, tenant)+"/select/logsql/query?"+params.Encode(), nil)
	if err != nil {
		return nil, err
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 2000))
		if resp.StatusCode == http.StatusBadRequest {
			return nil, errQueryStatus{msg: "logs query failed: " + strings.TrimSpace(string(msg))}
		}
		return nil, &backendStatusError{Backend: "logs", Code: resp.StatusCode}
	}
	rows := []map[string]string{}
	sc := bufio.NewScanner(io.LimitReader(resp.Body, logsMaxBytes))
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() && len(rows) < limit {
		var raw map[string]any
		if json.Unmarshal(sc.Bytes(), &raw) != nil {
			continue
		}
		row := make(map[string]string, len(raw))
		for k, v := range raw {
			row[k] = fmt.Sprint(v)
		}
		rows = append(rows, row)
	}
	return rows, sc.Err()
}

// traceBounds is the first span start and the last span end.
func traceBounds(t jaegerTrace) (time.Time, time.Time) {
	if len(t.Spans) == 0 {
		return time.Time{}, time.Time{}
	}
	lo, hi := t.Spans[0].StartTime, int64(0)
	for _, sp := range t.Spans {
		lo = min(lo, sp.StartTime)
		hi = max(hi, sp.StartTime+sp.Duration)
	}
	return time.UnixMicro(lo), time.UnixMicro(hi)
}

func (s *Server) moduleOn(ctx context.Context, sess Session, m features.Module) bool {
	return s.modules(ctx, sess).On(m)
}

// traceLogs answers GET /api/traces/{id}/logs: every log line of the trace,
// oldest first, with how many came from each span.
func (s *Server) traceLogs(w http.ResponseWriter, r *http.Request, sess Session) {
	if !s.moduleOn(r.Context(), sess, features.Logs) {
		writeJSON(w, http.StatusOK, map[string]any{"enabled": false, "logs": []CorrelatedLog{}})
		return
	}
	t, ok := s.loadTrace(w, r, sess)
	if !ok {
		return
	}
	lo, hi := traceBounds(t)
	start, end := lo.Add(-traceLogsPadding), hi.Add(traceLogsPadding)
	rows, err := s.logsSelect(r.Context(), sess.TenantID, traceFilter(t.TraceID)+" | sort by (_time)", start, end, traceLogsMax+1)
	if err != nil {
		s.backendError(w, "logs", err)
		return
	}
	truncated := len(rows) > traceLogsMax
	if truncated {
		rows = rows[:traceLogsMax]
	}
	logs := make([]CorrelatedLog, 0, len(rows))
	bySpan := map[string]int{}
	spans := map[string]bool{}
	for _, sp := range t.Spans {
		spans[strings.ToLower(sp.SpanID)] = true
	}
	unmatched := 0
	for _, row := range rows {
		l := normaliseLog(row)
		logs = append(logs, l)
		if l.SpanID != "" && spans[l.SpanID] {
			bySpan[l.SpanID]++
		} else {
			unmatched++
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled": true, "trace_id": t.TraceID,
		"start": start.UTC().Format(time.RFC3339Nano), "end": end.UTC().Format(time.RFC3339Nano),
		"logs": logs, "by_span": bySpan, "without_span": unmatched, "truncated": truncated,
	})
}

// TraceOperation is one endpoint of a service in the trace, the slowest span
// of the trace on it compared with all its requests around that moment.
type TraceOperation struct {
	Endpoint   string  `json:"endpoint"`
	SpanMs     float64 `json:"span_ms"`
	SpanID     string  `json:"span_id"`
	Error      bool    `json:"error"`
	RPS        float64 `json:"rps"`
	ErrorRate  float64 `json:"error_rate"`
	P50        float64 `json:"p50_ms"`
	P95        float64 `json:"p95_ms"`
	P99        float64 `json:"p99_ms"`
	Percentile string  `json:"percentile"` // where the span falls: "<p50", "p50-p95", "p95-p99", ">p99" or "" without data
}

// TraceService is the RED context of one service of the trace.
type TraceService struct {
	Service     string            `json:"service"`
	Environment string            `json:"environment,omitempty"`
	Operations  []TraceOperation  `json:"operations"`
	Series      map[string]Series `json:"series"`
}

func percentileBand(ms, p50, p95, p99 float64) string {
	switch {
	case p50 == 0 && p95 == 0 && p99 == 0:
		return ""
	case ms <= p50:
		return "<p50"
	case ms <= p95:
		return "p50-p95"
	case ms <= p99:
		return "p95-p99"
	default:
		return ">p99"
	}
}

func kvValue(tags []jaegerKV, key string) string {
	for _, t := range tags {
		if t.Key == key {
			return fmt.Sprint(t.Value)
		}
	}
	return ""
}

// traceMetrics answers GET /api/traces/{id}/metrics: for each service of the
// trace, its RED series around the trace and, for the endpoints the trace
// went through, how the trace's own span compares with every request.
func (s *Server) traceMetrics(w http.ResponseWriter, r *http.Request, sess Session) {
	t, ok := s.loadTrace(w, r, sess)
	if !ok {
		return
	}
	lo, hi := traceBounds(t)
	now := time.Now()
	type svcInfo struct {
		env string
		ops map[string]*TraceOperation
	}
	svcs := map[string]*svcInfo{}
	for _, sp := range t.Spans {
		kind := kvValue(sp.Tags, "span.kind")
		if kind != "server" && kind != "consumer" {
			continue // RED counts server and consumer spans only (redq.ServerSel)
		}
		p := t.Processes[sp.ProcessID]
		si := svcs[p.ServiceName]
		if si == nil {
			si = &svcInfo{env: kvValue(p.Tags, "deployment.environment.name"), ops: map[string]*TraceOperation{}}
			svcs[p.ServiceName] = si
		}
		ms := float64(sp.Duration) / 1000
		op := si.ops[sp.OperationName]
		if op == nil || ms > op.SpanMs {
			si.ops[sp.OperationName] = &TraceOperation{Endpoint: sp.OperationName, SpanMs: ms, SpanID: sp.SpanID, Error: isErrorSpan(sp)}
		}
	}
	names := make([]string, 0, len(svcs))
	for n := range svcs {
		names = append(names, n)
	}
	sort.Strings(names)
	if len(names) > traceMetricsSvcs {
		names = names[:traceMetricsSvcs]
	}
	// Chart: traceMetricsSpan on each side of the trace, never in the future.
	chartEnd := hi.Add(traceMetricsSpan)
	if chartEnd.After(now) {
		chartEnd = now
	}
	chartRng := chartEnd.Sub(lo.Add(-traceMetricsSpan))
	step := stepFor(chartRng)
	// Numbers: the traceMetricsStat window that ends after the trace.
	statAt := hi.Add(traceMetricsStat / 2)
	if statAt.After(now) {
		statAt = now
	}
	out := make([]TraceService, 0, len(names))
	for _, name := range names {
		si := svcs[name]
		sel := serverSel + "," + lService + "=" + promLabel(name)
		if si.env != "" {
			sel += "," + lEnv + "=" + promLabel(si.env)
		}
		ts := redq.Q{By: lService, Sel: sel, Window: step}
		chart := []queryJob{
			{name: "ts_rps", range_: true, q: ts.Rate()},
			{name: "ts_err", range_: true, q: ts.ErrorRatio()},
			{name: "ts_p95", range_: true, q: ts.Quantile(0.95)},
		}
		res, err := s.runAll(r.Context(), sess.TenantID, chart, chartEnd, chartRng, step)
		if err != nil {
			s.backendError(w, "metrics", err)
			return
		}
		stats, err := s.runAll(r.Context(), sess.TenantID, redQueries(lSpan, sel, traceMetricsStat), statAt, traceMetricsStat, 0)
		if err != nil {
			s.backendError(w, "metrics", err)
			return
		}
		rows := mergeRows(stats, func(m map[string]string) string { return m[lSpan] },
			func(m map[string]string) REDRow { return REDRow{Endpoint: m[lSpan]} })
		byEndpoint := map[string]REDRow{}
		for _, row := range rows {
			byEndpoint[row.Endpoint] = row
		}
		ts2 := TraceService{Service: name, Environment: si.env, Series: map[string]Series{}}
		for _, n := range []string{"rps", "err", "p95"} {
			sr := Series{Name: n, Points: [][2]float64{}}
			for _, smp := range res["ts_"+n] {
				for _, v := range smp.Values {
					at, _ := v[0].(float64)
					sr.Points = append(sr.Points, [2]float64{at, sampleValue(v)})
				}
			}
			if n == "rps" {
				sr.Points = zeroFill(sr.Points, chartEnd, chartRng, step)
			}
			ts2.Series[n] = sr
		}
		for _, op := range si.ops {
			row := byEndpoint[op.Endpoint]
			op.RPS, op.ErrorRate = round3(row.RPS), round3(row.ErrorRate)
			op.P50, op.P95, op.P99 = round3(row.P50), round3(row.P95), round3(row.P99)
			op.Percentile = percentileBand(op.SpanMs, op.P50, op.P95, op.P99)
			ts2.Operations = append(ts2.Operations, *op)
		}
		sort.Slice(ts2.Operations, func(i, j int) bool { return ts2.Operations[i].SpanMs > ts2.Operations[j].SpanMs })
		out = append(out, ts2)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"trace_id": t.TraceID, "start": lo.Unix(), "end": hi.Unix(),
		"chart_start": chartEnd.Add(-chartRng).Unix(), "chart_end": chartEnd.Unix(), "step_seconds": int(step.Seconds()),
		"services": out,
	})
}

func round3(f float64) float64 { return math.Round(f*1000) / 1000 }

// serviceLogs answers GET /api/red/services/{name}/logs?range=&env=&severity=&q=:
// the service's newest log lines, each with its trace id when it has one,
// plus how many lines in the range carry a trace id (correlation coverage).
func (s *Server) serviceLogs(w http.ResponseWriter, r *http.Request, sess Session) {
	if !s.moduleOn(r.Context(), sess, features.Logs) {
		writeJSON(w, http.StatusOK, map[string]any{"enabled": false, "logs": []CorrelatedLog{}})
		return
	}
	window, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	envList, ok := queryEnvs(w, r)
	if !ok {
		return
	}
	in := r.URL.Query()
	filter := `"service.name":=` + logsQLString(r.PathValue("name"))
	if f := envs.LogsQLFilter(`"deployment.environment.name"`, envList); f != "" {
		filter += " " + f
	}
	if sev := strings.TrimSpace(in.Get("severity")); sev != "" {
		// OTLP severityText lands in severity_text; JSON loggers write level.
		parts := []string{}
		for _, f := range []string{"severity_text", "severity", "level"} {
			for _, v := range []string{strings.ToUpper(sev), strings.ToLower(sev)} {
				parts = append(parts, f+":="+logsQLString(v))
			}
		}
		filter += " (" + strings.Join(parts, " OR ") + ")"
	}
	if in.Get("traced") == "true" {
		parts := make([]string, len(traceIDFields))
		for i, f := range traceIDFields {
			parts[i] = logsQLField(f) + `:*`
		}
		filter += " (" + strings.Join(parts, " OR ") + ")"
	}
	if text := strings.TrimSpace(in.Get("q")); text != "" {
		if len(text) > 200 {
			writeError(w, http.StatusBadRequest, "q is at most 200 characters")
			return
		}
		filter += " " + logsQLString(text)
	}
	limit := serviceLogsMax
	if raw := in.Get("limit"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 {
			limit = min(n, serviceLogsMax)
		}
	}
	now := time.Now()
	start := now.Add(-rng)
	rows, err := s.logsSelect(r.Context(), sess.TenantID, filter+" | sort by (_time) desc", start, now, limit)
	if err != nil {
		s.backendError(w, "logs", err)
		return
	}
	logs := make([]CorrelatedLog, 0, len(rows))
	for _, row := range rows {
		logs = append(logs, normaliseLog(row))
	}
	// Coverage over the whole range, not just the page.
	countParts := make([]string, len(traceIDFields))
	for i, f := range traceIDFields {
		countParts[i] = "count(" + logsQLField(f) + ")"
	}
	total, traced := 0.0, 0.0
	cov, err := s.logsSelect(r.Context(), sess.TenantID,
		`"service.name":=`+logsQLString(r.PathValue("name"))+" | stats count() total, "+strings.Join(countParts, ", "), start, now, 1)
	if err == nil && len(cov) == 1 {
		for k, v := range cov[0] {
			f, _ := strconv.ParseFloat(v, 64)
			if k == "total" {
				total = f
			} else {
				traced = max(traced, f) // one logger writes one of the fields
			}
		}
	}
	coverage := 0.0
	if total > 0 {
		coverage = round3(traced / total)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled": true, "service": r.PathValue("name"), "range": window,
		"logs": logs, "total": total, "with_trace": traced, "trace_coverage": coverage,
	})
}
