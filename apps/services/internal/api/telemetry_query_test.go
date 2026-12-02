package api

import (
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

// metricsBackend fakes VictoriaMetrics' query and label APIs; seen records
// the last request so a test can check what reached the store.
func metricsBackend(t *testing.T, series int, seen *url.URL) *Server {
	t.Helper()
	be := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*seen = *r.URL
		switch r.URL.Path {
		case "/api/v1/query_range", "/api/v1/query":
			if strings.Contains(r.URL.Query().Get("query"), "syntax(") {
				_, _ = io.WriteString(w, `{"status":"error","error":"unsupported function"}`)
				return
			}
			res := make([]string, series)
			for i := range res {
				res[i] = fmt.Sprintf(`{"metric":{"service":"s%d"},"values":[[0,"1"]]}`, i)
			}
			_, _ = io.WriteString(w, `{"status":"success","data":{"result":[`+strings.Join(res, ",")+`]}}`)
		case "/api/v1/labels":
			_, _ = io.WriteString(w, `{"status":"success","data":["__name__","service"]}`)
		case "/api/v1/label/__name__/values":
			_, _ = io.WriteString(w, `{"status":"success","data":["http_requests_total"]}`)
		default:
			http.Error(w, "bad path", http.StatusBadRequest)
		}
	}))
	t.Cleanup(be.Close)
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil)), client: be.Client()}
	s.backendURL = func(string, string) string { return be.URL }
	s.parseRangeFn = func(r *http.Request, _ string) (string, error) {
		if k := r.URL.Query().Get("range"); k != "" {
			return k, nil
		}
		return "1h", nil
	}
	return s
}

func call(h func(http.ResponseWriter, *http.Request, Session), path string) (*httptest.ResponseRecorder, map[string]any) {
	rec := httptest.NewRecorder()
	h(rec, httptest.NewRequest(http.MethodGet, path, nil), Session{TenantID: "abcdefgh"})
	var body map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	return rec, body
}

func TestQueryMetricsValidates(t *testing.T) {
	var seen url.URL
	s := metricsBackend(t, 1, &seen)
	for _, path := range []string{
		"/api/query/metrics",
		"/api/query/metrics?query=" + strings.Repeat("a", 4001),
		"/api/query/metrics?query=up&step=0",
		"/api/query/metrics?query=up&step=abc",
	} {
		if rec, _ := call(s.queryMetrics, path); rec.Code != http.StatusBadRequest {
			t.Errorf("%s: %d %s", path, rec.Code, rec.Body)
		}
	}
	// The store's own error is the query's fault: 400 with its message.
	rec, body := call(s.queryMetrics, "/api/query/metrics?query="+url.QueryEscape("syntax(up)"))
	if rec.Code != http.StatusBadRequest || !strings.Contains(fmt.Sprint(body["error"]), "unsupported function") {
		t.Errorf("store error: %d %s", rec.Code, rec.Body)
	}
}

func TestQueryMetricsBoundsSeriesAndPoints(t *testing.T) {
	var seen url.URL
	s := metricsBackend(t, queryMaxSeries+5, &seen)
	rec, body := call(s.queryMetrics, "/api/query/metrics?query=up&range=24h&step=1")
	if rec.Code != http.StatusOK {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if body["truncated"] != true || body["series"] != float64(queryMaxSeries+5) || len(body["result"].([]any)) != queryMaxSeries {
		t.Errorf("not bounded: truncated=%v series=%v result=%d", body["truncated"], body["series"], len(body["result"].([]any)))
	}
	// A 1 s step over 24 h is raised so the answer keeps at most queryMaxPoints points.
	if step := body["step_seconds"].(float64); step < 24*3600/queryMaxPoints {
		t.Errorf("step %v allows more than %d points", step, queryMaxPoints)
	}
	if seen.Path != "/api/v1/query_range" {
		t.Errorf("range query went to %s", seen.Path)
	}
	// instant=true asks one point in time, no step.
	_, body = call(s.queryMetrics, "/api/query/metrics?query=up&instant=true")
	if _, ok := body["step_seconds"]; ok || seen.Path != "/api/v1/query" {
		t.Errorf("instant query: path %s, body %v", seen.Path, body)
	}
}

func TestQueryMetricLabels(t *testing.T) {
	var seen url.URL
	s := metricsBackend(t, 1, &seen)
	rec, body := call(s.queryMetricLabels, "/api/query/metrics/labels")
	if rec.Code != http.StatusOK || body["label"] != "__name__" || seen.Path != "/api/v1/label/__name__/values" {
		t.Fatalf("metric names: %d %v (path %s)", rec.Code, body, seen.Path)
	}
	_, body = call(s.queryMetricLabels, "/api/query/metrics/labels?label=*&match="+url.QueryEscape(`{job="api"}`))
	if seen.Path != "/api/v1/labels" || seen.Query().Get("match[]") != `{job="api"}` || len(body["values"].([]any)) != 2 {
		t.Fatalf("label names: %v (path %s, query %s)", body, seen.Path, seen.RawQuery)
	}
	// A store answer other than 200 becomes a 400 that names the backend.
	rec, body = call(s.queryMetricLabels, "/api/query/metrics/labels?label=job")
	if rec.Code != http.StatusBadRequest || !strings.HasPrefix(fmt.Sprint(body["error"]), "metrics query failed") {
		t.Fatalf("store refusal: %d %v", rec.Code, body)
	}
}

// The environment picker scopes metrics like logs and events: every
// selector gets the environment through extra_filters.
func TestQueryMetricsScopesTheEnvironment(t *testing.T) {
	var seen url.URL
	s := metricsBackend(t, 1, &seen)
	if rec, _ := call(s.queryMetrics, "/api/query/metrics?query=up&env=staging"); rec.Code != http.StatusOK {
		t.Fatalf("status %d %s", rec.Code, rec.Body)
	}
	if got := seen.Query()["extra_filters[]"]; len(got) != 1 || got[0] != `{deployment_environment_name="staging"}` {
		t.Fatalf("extra_filters = %v", got)
	}
	if _, _ = call(s.queryMetrics, "/api/query/metrics?query=up"); seen.Query().Has("extra_filters[]") {
		t.Fatalf("no env must not filter: %v", seen.Query())
	}
}

// Query autocomplete: field=<name> answers the field's frequent values.
func TestQueryLogFieldValues(t *testing.T) {
	var got url.URL
	be := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = *r.URL
		_, _ = io.WriteString(w, `{"values":[{"value":"checkout","hits":12}]}`)
	}))
	t.Cleanup(be.Close)
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil)), client: be.Client()}
	s.backendURL = func(string, string) string { return be.URL }
	s.parseRangeFn = func(*http.Request, string) (string, error) { return "1h", nil }
	rec, body := call(s.queryLogFields, "/api/query/logs/fields?field=service.name")
	if rec.Code != http.StatusOK || got.Path != "/select/logsql/field_values" || got.Query().Get("field") != "service.name" {
		t.Fatalf("status %d path %s query %s", rec.Code, got.Path, got.RawQuery)
	}
	if vals, _ := body["values"].([]any); len(vals) != 1 {
		t.Fatalf("values %v", body)
	}
	if rec, _ := call(s.queryLogFields, "/api/query/logs/fields?field="+url.QueryEscape("a\nb")); rec.Code != http.StatusBadRequest {
		t.Fatalf("newline field: %d", rec.Code)
	}
	if _, _ = call(s.queryLogFields, "/api/query/logs/fields"); got.Path != "/select/logsql/field_names" {
		t.Fatalf("no field: %s", got.Path)
	}
}
