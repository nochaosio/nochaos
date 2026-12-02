package api

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

const corrTraceID = "4bf92f3577b34da6a3ce929d0e0e4736"

// corrTrace: web (server span 5) -> api (server span 7, 120 ms, error).
func corrTrace(at time.Time) string {
	us := at.UnixMicro()
	return `{"data":[{"traceID":"` + corrTraceID + `","processes":{
	  "p1":{"serviceName":"web","tags":[{"key":"deployment.environment.name","type":"string","value":"production"},{"key":"tenant.id","type":"string","value":"abcdefgh"}]},
	  "p2":{"serviceName":"api","tags":[{"key":"deployment.environment.name","type":"string","value":"production"}]}},
	  "spans":[
	   {"traceID":"` + corrTraceID + `","spanID":"0000000000000005","operationName":"GET /checkout","startTime":` + jsonInt(us) + `,"duration":150000,"processID":"p1","tags":[{"key":"span.kind","type":"string","value":"server"}]},
	   {"traceID":"` + corrTraceID + `","spanID":"0000000000000006","operationName":"GET api","references":[{"refType":"CHILD_OF","spanID":"0000000000000005"}],"startTime":` + jsonInt(us+1000) + `,"duration":125000,"processID":"p1","tags":[{"key":"span.kind","type":"string","value":"client"}]},
	   {"traceID":"` + corrTraceID + `","spanID":"0000000000000007","operationName":"GET /pay","references":[{"refType":"CHILD_OF","spanID":"0000000000000006"}],"startTime":` + jsonInt(us+2000) + `,"duration":120000,"processID":"p2","tags":[{"key":"span.kind","type":"string","value":"server"},{"key":"otel.status_code","type":"string","value":"ERROR"}]}
	  ]}]}`
}

func jsonInt(n int64) string {
	b, _ := json.Marshal(n)
	return string(b)
}

type corrBackend struct {
	mu         sync.Mutex // the API runs metric queries in parallel
	logQueries []url.Values
	promQs     []string
	logsBody   string
}

func corrServer(t *testing.T, b *corrBackend, at time.Time) *Server {
	t.Helper()
	be := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/select/jaeger/api/traces/"):
			_, _ = io.WriteString(w, corrTrace(at))
		case r.URL.Path == "/select/logsql/query":
			b.mu.Lock()
			b.logQueries = append(b.logQueries, r.URL.Query())
			b.mu.Unlock()
			if strings.Contains(r.URL.Query().Get("query"), "| stats") {
				_, _ = io.WriteString(w, `{"total":"10","count(trace_id)":"7","count(traceId)":"0","count(traceID)":"0","count(\"trace.id\")":"0"}`+"\n")
				return
			}
			_, _ = io.WriteString(w, b.logsBody)
		case strings.HasPrefix(r.URL.Path, "/api/v1/query"):
			q := r.URL.Query().Get("query")
			b.mu.Lock()
			b.promQs = append(b.promQs, q)
			b.mu.Unlock()
			if r.URL.Path == "/api/v1/query_range" {
				_, _ = io.WriteString(w, `{"status":"success","data":{"result":[{"metric":{"service_name":"x"},"values":[[`+jsonInt(at.Unix()/60*60)+`,"2.5"]]}]}}`)
				return
			}
			v := "1"
			switch {
			case strings.Contains(q, "0.5,"):
				v = "40"
			case strings.Contains(q, "0.95,"):
				v = "100"
			case strings.Contains(q, "0.99,"):
				v = "200"
			}
			_, _ = io.WriteString(w, `{"status":"success","data":{"result":[{"metric":{"span_name":"GET /pay"},"value":[0,"`+v+`"]},{"metric":{"span_name":"GET /checkout"},"value":[0,"`+v+`"]}]}}`)
		default:
			t.Errorf("unexpected backend call %s", r.URL)
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(be.Close)
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil)), client: be.Client()}
	s.backendURL = func(component, tenant string) string { return be.URL }
	s.parseRangeFn = func(*http.Request, string) (string, error) { return "1h", nil }
	return s
}

func corrGet(t *testing.T, h func(http.ResponseWriter, *http.Request, Session), pattern, target string, out any) int {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) { h(w, r, Session{TenantID: "abcdefgh"}) })
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, target, nil))
	if out != nil {
		if err := json.Unmarshal(rec.Body.Bytes(), out); err != nil {
			t.Fatalf("decode %s: %v (%s)", target, err, rec.Body.String())
		}
	}
	return rec.Code
}

func TestTraceLogsFindsEveryLoggerFieldInTheTraceWindow(t *testing.T) {
	at := time.Now().Add(-10 * time.Minute).Truncate(time.Second)
	b := &corrBackend{logsBody: strings.Join([]string{
		`{"_time":"t1","_msg":"charging card","severity":"INFO","service.name":"api","trace_id":"` + corrTraceID + `","span_id":"0000000000000007","tenant.id":"abcdefgh","card.last4":"4242"}`,
		`{"_time":"t2","_msg":"card declined","level":"error","service.name":"api","traceId":"` + strings.ToUpper(corrTraceID) + `","spanId":"0000000000000007"}`,
		`{"_time":"t3","_msg":"checkout failed","severity":"WARN","service.name":"web","trace_id":"` + corrTraceID + `"}`,
	}, "\n") + "\n"}
	s := corrServer(t, b, at)
	var got struct {
		Enabled     bool            `json:"enabled"`
		Logs        []CorrelatedLog `json:"logs"`
		BySpan      map[string]int  `json:"by_span"`
		WithoutSpan int             `json:"without_span"`
		Start, End  string
	}
	if code := corrGet(t, s.traceLogs, "GET /api/traces/{id}/logs", "/api/traces/"+corrTraceID+"/logs", &got); code != 200 {
		t.Fatalf("status %d", code)
	}
	if !got.Enabled || len(got.Logs) != 3 {
		t.Fatalf("want 3 logs, got %+v", got)
	}
	if got.BySpan["0000000000000007"] != 2 || got.WithoutSpan != 1 {
		t.Errorf("by_span %v without_span %d", got.BySpan, got.WithoutSpan)
	}
	l := got.Logs[1]
	if l.Severity != "ERROR" || l.TraceID != corrTraceID || l.SpanID != "0000000000000007" {
		t.Errorf("normalised log %+v", l)
	}
	if _, leak := got.Logs[0].Fields["tenant.id"]; leak {
		t.Error("tenant.id must not reach the customer")
	}
	if got.Logs[0].Fields["card.last4"] != "4242" {
		t.Errorf("attributes kept: %v", got.Logs[0].Fields)
	}
	q := b.logQueries[0]
	for _, want := range []string{`trace_id:="` + corrTraceID + `"`, `traceId:="`, `"trace.id":="`, strings.ToUpper(corrTraceID), "sort by (_time)"} {
		if !strings.Contains(q.Get("query"), want) {
			t.Errorf("query %q lacks %q", q.Get("query"), want)
		}
	}
	start, _ := time.Parse(time.RFC3339Nano, q.Get("start"))
	end, _ := time.Parse(time.RFC3339Nano, q.Get("end"))
	if !start.Equal(at.Add(-traceLogsPadding)) || !end.Equal(at.Add(150*time.Millisecond+traceLogsPadding)) {
		t.Errorf("window %s..%s, trace at %s", start, end, at)
	}
}

func TestTraceLogsRejectsBadIDs(t *testing.T) {
	s := corrServer(t, &corrBackend{}, time.Now())
	if code := corrGet(t, s.traceLogs, "GET /api/traces/{id}/logs", "/api/traces/not-hex-at-all!!/logs", nil); code != 400 {
		t.Errorf("status %d, want 400", code)
	}
}

func TestTraceMetricsComparesSpansWithTheirEndpoint(t *testing.T) {
	at := time.Now().Add(-2 * time.Hour).Truncate(time.Second)
	b := &corrBackend{}
	s := corrServer(t, b, at)
	var got struct {
		Services []TraceService `json:"services"`
		Start    int64          `json:"start"`
	}
	if code := corrGet(t, s.traceMetrics, "GET /api/traces/{id}/metrics", "/api/traces/"+corrTraceID+"/metrics", &got); code != 200 {
		t.Fatalf("status %d", code)
	}
	if len(got.Services) != 2 || got.Services[0].Service != "api" || got.Services[1].Service != "web" {
		t.Fatalf("services %+v", got.Services)
	}
	api := got.Services[0]
	if api.Environment != "production" || len(api.Operations) != 1 {
		t.Fatalf("api %+v", api)
	}
	op := api.Operations[0]
	// 120 ms with p50 40, p95 100, p99 200: between p95 and p99.
	if op.Endpoint != "GET /pay" || op.SpanMs != 120 || !op.Error || op.Percentile != "p95-p99" || op.P95 != 100 {
		t.Errorf("operation %+v", op)
	}
	// web's client span is not an endpoint: only GET /checkout.
	if len(got.Services[1].Operations) != 1 || got.Services[1].Operations[0].Endpoint != "GET /checkout" {
		t.Errorf("web operations %+v", got.Services[1].Operations)
	}
	if len(api.Series["rps"].Points) == 0 {
		t.Error("no rps series")
	}
	for _, q := range b.promQs {
		if !strings.Contains(q, `deployment_environment_name="production"`) {
			t.Errorf("query not scoped to the trace's environment: %s", q)
		}
	}
}

func TestServiceLogsReportsTraceCoverage(t *testing.T) {
	b := &corrBackend{logsBody: `{"_time":"t1","_msg":"hello","severity":"INFO","service.name":"api","trace_id":"` + corrTraceID + `"}` + "\n" +
		`{"_time":"t0","_msg":"no trace","severity":"INFO","service.name":"api"}` + "\n"}
	s := corrServer(t, b, time.Now())
	var got struct {
		Logs          []CorrelatedLog `json:"logs"`
		Total         float64         `json:"total"`
		WithTrace     float64         `json:"with_trace"`
		TraceCoverage float64         `json:"trace_coverage"`
	}
	if code := corrGet(t, s.serviceLogs, "GET /api/red/services/{name}/logs", `/api/red/services/api/logs?severity=error&traced=true&q=card%22declined`, &got); code != 200 {
		t.Fatalf("status %d", code)
	}
	if len(got.Logs) != 2 || got.Logs[0].TraceID != corrTraceID || got.Logs[1].TraceID != "" {
		t.Errorf("logs %+v", got.Logs)
	}
	if got.Total != 10 || got.WithTrace != 7 || got.TraceCoverage != 0.7 {
		t.Errorf("coverage %v/%v = %v", got.WithTrace, got.Total, got.TraceCoverage)
	}
	q := b.logQueries[0].Get("query")
	for _, want := range []string{`"service.name":="api"`, `severity_text:="ERROR"`, `trace_id:*`, `"card\"declined"`, "sort by (_time) desc"} {
		if !strings.Contains(q, want) {
			t.Errorf("query %q lacks %q", q, want)
		}
	}
}

func TestTraceSearchWindow(t *testing.T) {
	if _, _, ok, err := searchWindow("", ""); ok || err != nil {
		t.Error("no window expected")
	}
	if _, _, _, err := searchWindow("200", "100"); err == nil {
		t.Error("start after end must fail")
	}
	a, b, ok, err := searchWindow("100", "200")
	if !ok || err != nil || a.Unix() != 100 || b.Unix() != 200 {
		t.Errorf("window %v %v %v %v", a, b, ok, err)
	}
}
