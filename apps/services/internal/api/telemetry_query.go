package api

import (
	"bufio"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
)

// queryMetrics answers GET /api/query/metrics?query=&range=&step=&instant=:
// MetricsQL against the tenant's VictoriaMetrics, bounded in series and points.
// from and to (unix seconds, both or neither) replace the range with an
// absolute window and are echoed in the answer.
func (s *Server) queryMetrics(w http.ResponseWriter, r *http.Request, sess Session) {
	win, err := s.queryWindow(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	window, rng, at := "custom", win.Rng, win.At
	if !win.Abs {
		if window, rng, err = s.parseRange(r, sess.TenantID); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		at = time.Now()
	}
	in := r.URL.Query()
	q := strings.TrimSpace(in.Get("query"))
	if q == "" || len(q) > 4000 {
		writeError(w, http.StatusBadRequest, "query is required (MetricsQL, at most 4000 characters)")
		return
	}
	var step time.Duration
	if in.Get("instant") != "true" {
		step = max(rng/queryMaxPoints, time.Minute)
		if raw := in.Get("step"); raw != "" {
			n, err := strconv.Atoi(raw)
			if err != nil || n < 1 {
				writeError(w, http.StatusBadRequest, "step must be a number of seconds")
				return
			}
			step = max(time.Duration(n)*time.Second, rng/queryMaxPoints)
		}
	}
	// The environment picker scopes every selector (VictoriaMetrics
	// extra_filters), like the logs and events explorers; an MCP key's own
	// environment always wins.
	env, ok := scopeEnvs(w, r, sess)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	res, err := s.queryEnv(ctx, sess.TenantID, env, q, at, rng, step)
	if err != nil {
		var ue *url.Error
		if errors.As(err, &ue) || isTimeout(err) {
			s.backendError(w, "metrics", err)
			return
		}
		writeError(w, http.StatusBadRequest, err.Error()) // the query's own error, for whoever wrote it
		return
	}
	total := len(res)
	if total > queryMaxSeries {
		res = res[:queryMaxSeries]
	}
	out := map[string]any{"query": q, "range": window, "series": total, "truncated": total > queryMaxSeries, "result": res}
	if step > 0 {
		out["step_seconds"] = int(step.Seconds())
	}
	if win.Abs {
		out["from"], out["to"] = win.From, win.To
	}
	writeJSON(w, http.StatusOK, out)
}

// queryMetricLabels answers GET /api/query/metrics/labels?label=&match=:
// the values of one label (default __name__, the metric names), or the label
// names when label is "*". match is an optional series selector.
func (s *Server) queryMetricLabels(w http.ResponseWriter, r *http.Request, sess Session) {
	_, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	in := r.URL.Query()
	label := cmp.Or(in.Get("label"), "__name__")
	path := "/api/v1/label/" + url.PathEscape(label) + "/values"
	if label == "*" {
		path = "/api/v1/labels"
	}
	params := url.Values{"start": {strconv.FormatInt(time.Now().Add(-rng).Unix(), 10)}, "limit": {"1000"}}
	if m := in.Get("match"); m != "" {
		params.Set("match[]", m)
	}
	env, ok := scopeEnvs(w, r, sess)
	if !ok {
		return
	}
	metricsEnvFilter(params, env)
	var body struct {
		Status string   `json:"status"`
		Error  string   `json:"error"`
		Data   []string `json:"data"`
	}
	if err := s.backendGet(r.Context(), backends.Metrics, sess.TenantID, path, params, &body); err != nil {
		s.queryError(w, "metrics", err)
		return
	}
	if body.Status != "success" {
		writeError(w, http.StatusBadRequest, body.Error)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"label": label, "values": body.Data})
}

// queryLogs answers GET /api/query/logs?query=&range=&limit=: LogsQL against
// the tenant's VictoriaLogs. Pipes such as "| stats count()" work too.
func (s *Server) queryLogs(w http.ResponseWriter, r *http.Request, sess Session) {
	window, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	in := r.URL.Query()
	q := strings.TrimSpace(in.Get("query"))
	if q == "" || len(q) > 4000 {
		writeError(w, http.StatusBadRequest, "query is required (LogsQL, at most 4000 characters; * matches every log)")
		return
	}
	limit := 100
	if raw := in.Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 {
			writeError(w, http.StatusBadRequest, "limit must be a positive integer")
			return
		}
		limit = min(n, logsMaxRows)
	}
	now := time.Now()
	params := url.Values{"query": {q}, "limit": {strconv.Itoa(limit)},
		"start": {now.Add(-rng).Format(time.RFC3339)}, "end": {now.Format(time.RFC3339)}}
	// The environment picker scopes the logs like the metrics (VictoriaLogs
	// extra_filters, whatever the query says).
	env, ok := scopeEnvs(w, r, sess)
	if !ok {
		return
	}
	logsEnvFilter(params, env)
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.backendURL(backends.Logs.Name, sess.TenantID)+"/select/logsql/query?"+params.Encode(), nil)
	if err != nil {
		s.internalError(w, err)
		return
	}
	resp, err := s.client.Do(req)
	if err != nil {
		s.backendError(w, "logs", err)
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 2000))
		writeError(w, http.StatusBadRequest, "logs query failed: "+strings.TrimSpace(string(msg)))
		return
	}
	rows := []map[string]any{}
	sc := bufio.NewScanner(io.LimitReader(resp.Body, logsMaxBytes))
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() && len(rows) < limit {
		var row map[string]any
		if json.Unmarshal(sc.Bytes(), &row) == nil {
			rows = append(rows, row)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"query": q, "range": window, "rows": len(rows), "limit": limit, "result": rows})
}

// queryLogFields answers GET /api/query/logs/fields?query=: the log field
// names (with hits) seen in the range, to write LogsQL filters; with
// field=<name>, the most frequent values of that field instead (query
// autocomplete).
func (s *Server) queryLogFields(w http.ResponseWriter, r *http.Request, sess Session) {
	_, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	now := time.Now()
	params := url.Values{"query": {cmp.Or(strings.TrimSpace(r.URL.Query().Get("query")), "*")},
		"start": {now.Add(-rng).Format(time.RFC3339)}, "end": {now.Format(time.RFC3339)}}
	env, ok := scopeEnvs(w, r, sess)
	if !ok {
		return
	}
	logsEnvFilter(params, env)
	var body struct {
		Values []struct {
			Value string `json:"value"`
			Hits  int64  `json:"hits"`
		} `json:"values"`
	}
	path := "/select/logsql/field_names"
	if field := strings.TrimSpace(r.URL.Query().Get("field")); field != "" {
		if len(field) > 200 || strings.ContainsAny(field, "\n\r") {
			writeError(w, http.StatusBadRequest, "invalid field name")
			return
		}
		path = "/select/logsql/field_values"
		params.Set("field", field)
		params.Set("limit", "100")
	}
	if err := s.backendGet(r.Context(), backends.Logs, sess.TenantID, path, params, &body); err != nil {
		s.queryError(w, "logs", err)
		return
	}
	if path != "/select/logsql/field_names" {
		writeJSON(w, http.StatusOK, map[string]any{"values": body.Values})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"fields": body.Values})
}

// errQueryStatus is a non-200 answer of a store to a query: the query's fault.
type errQueryStatus struct{ msg string }

func (e errQueryStatus) Error() string { return e.msg }

// backendGet GETs a tenant store path and decodes its JSON answer.
func (s *Server) backendGet(ctx context.Context, c backends.Component, tenant, path string, params url.Values, out any) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.backendURL(c.Name, tenant)+path+"?"+params.Encode(), nil)
	if err != nil {
		return err
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 2000))
		return errQueryStatus{strings.TrimSpace(string(msg))}
	}
	return json.NewDecoder(io.LimitReader(resp.Body, logsMaxBytes)).Decode(out)
}

func (s *Server) queryError(w http.ResponseWriter, backend string, err error) {
	var qe errQueryStatus
	if errors.As(err, &qe) {
		writeError(w, http.StatusBadRequest, backend+" query failed: "+qe.msg)
		return
	}
	s.backendError(w, backend, err)
}
