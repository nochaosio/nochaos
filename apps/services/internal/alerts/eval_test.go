package alerts

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
	"github.com/nochaosio/nochaos/apps/services/internal/llm"
)

func TestAPMQueryEscapesAndScopes(t *testing.T) {
	r := base()
	r.Config.Service = `pay"ment`
	r.Environment = "staging"
	q := APMQuery(&r)
	if !strings.Contains(q, `service_name="pay\"ment"`) || !strings.Contains(q, `deployment_environment_name="staging"`) {
		t.Fatalf("not escaped/scoped: %s", q)
	}
	// No errors counts as 0 (not "no data") while there are calls, and the
	// ratio divides counts of the same window (never two rate()s).
	if !strings.Contains(q, " * 0) / ") || !strings.Contains(q, "[300s]") || strings.Contains(q, "rate(") {
		t.Fatalf("error rate must be errors/calls over the window, 0 without errors: %s", q)
	}
}

func TestLogsQueryRejectsPipes(t *testing.T) {
	r := base()
	r.Kind, r.Config = KindLogs, Config{Query: `error | delete`}
	if _, err := LogsQuery(&r); err == nil {
		t.Fatal("pipes must be rejected")
	}
	r.Config.Query = `level:error`
	r.Environment = "prod-1"
	q, err := LogsQuery(&r)
	if err != nil || q != `_time:300s deployment.environment.name:="prod-1" (level:error) | stats count() as n` {
		t.Fatalf("q=%q err=%v", q, err)
	}
}

// backend fakes VictoriaMetrics, VictoriaLogs and ClickHouse for one tenant and
// records which tenant each request was routed to.
func backend(t *testing.T, seen *[]string) (*Evaluator, func()) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*seen = append(*seen, r.URL.Path)
		switch {
		case strings.HasSuffix(r.URL.Path, "/api/v1/query"):
			if strings.Contains(r.URL.Query().Get("query"), "broken") {
				_, _ = io.WriteString(w, `{"status":"error","error":"parse error"}`)
				return
			}
			_, _ = io.WriteString(w, `{"status":"success","data":{"result":[{"value":[0,"0.2"]},{"value":[0,"0.7"]},{"value":[0,"NaN"]}]}}`)
		case strings.HasSuffix(r.URL.Path, "/select/logsql/stats_query"):
			_, _ = io.WriteString(w, `{"status":"success","data":{"result":[]}}`)
		default: // ClickHouse
			body, _ := io.ReadAll(r.Body)
			if r.Header.Get("X-ClickHouse-User") != "grafana" || strings.Contains(string(body), "payment.failed") {
				http.Error(w, "parameters must be bound, not inlined", 400)
				return
			}
			_, _ = io.WriteString(w, `{"data":[{"n":42}]}`)
		}
	}))
	e := &Evaluator{HTTP: srv.Client(), URL: func(c backends.Component, tenant string) string {
		*seen = append(*seen, c.Name+"@"+tenant)
		return srv.URL + "/" + c.Name
	}}
	return e, srv.Close
}

func TestEvaluateKinds(t *testing.T) {
	var seen []string
	e, stop := backend(t, &seen)
	defer stop()
	ctx := context.Background()

	m := base()
	m.TenantID, m.Kind, m.Op, m.Config = "abcdefgh", KindMetrics, ">", Config{Query: "up"}
	if res := e.Evaluate(ctx, &m); res.Err != nil || !res.HasData || res.Value != 0.7 {
		t.Fatalf("metrics worst series for >: %+v", res)
	}
	m.Op = "<"
	if res := e.Evaluate(ctx, &m); res.Value != 0.2 {
		t.Fatalf("metrics worst series for <: %+v", res)
	}
	m.Config.Query = "broken("
	if res := e.Evaluate(ctx, &m); res.Err == nil {
		t.Fatal("query error must surface")
	}

	l := base()
	l.TenantID, l.Kind, l.Config = "abcdefgh", KindLogs, Config{Query: "level:error"}
	if res := e.Evaluate(ctx, &l); res.Err != nil || !res.HasData || res.Value != 0 {
		t.Fatalf("no matching logs is a zero count: %+v", res)
	}

	ev := base()
	ev.TenantID, ev.Kind, ev.Config = "abcdefgh", KindEvents, Config{EventType: "payment.failed", Search: "BR"}
	if res := e.Evaluate(ctx, &ev); res.Err != nil || res.Value != 42 {
		t.Fatalf("events count: %+v", res)
	}
	for _, s := range seen {
		if strings.Contains(s, "@") && !strings.HasSuffix(s, "@abcdefgh") {
			t.Fatalf("query routed to another tenant: %s", s)
		}
	}
}

type fakeHB struct {
	at time.Time
	ok bool
}

func (f fakeHB) LastPing(context.Context, string) (time.Time, bool, error) { return f.at, f.ok, nil }

func TestEvaluateHeartbeat(t *testing.T) {
	ctx := context.Background()
	r := base()
	r.ID, r.Kind, r.Config = "123e4567-e89b-4a5b-8c6d-123456789abc", KindHeartbeat, Config{Heartbeat: "job"}
	if err := r.Validate(); err != nil {
		t.Fatal(err)
	}

	e := &Evaluator{}
	if res := e.Evaluate(ctx, &r); res.Err == nil {
		t.Fatal("no heartbeat source must surface as an error")
	}

	e.HB = fakeHB{} // never pinged: no data, so it does not fire before the first run
	if res := e.Evaluate(ctx, &r); res.Err != nil || res.HasData {
		t.Fatalf("never pinged must be nodata: %+v", res)
	}

	e.HB = fakeHB{at: time.Now().Add(-10 * time.Minute), ok: true}
	res := e.Evaluate(ctx, &r)
	if res.Err != nil || !res.HasData || !r.Breached(res.Value) {
		t.Fatalf("10 min of silence over a %ds window must breach: %+v", r.WindowS, res)
	}

	e.HB = fakeHB{at: time.Now().Add(-time.Minute), ok: true}
	if res := e.Evaluate(ctx, &r); res.Err != nil || !res.HasData || r.Breached(res.Value) {
		t.Fatalf("a fresh ping must not breach: %+v", res)
	}

	r.ID = "" // preview of an unsaved rule
	if res := e.Evaluate(ctx, &r); res.Err != nil || res.HasData {
		t.Fatalf("unsaved rule must be nodata: %+v", res)
	}
}

type fakeProbe struct {
	failures int
	ran      bool
	checks   int
	uptime   float64
	p95      *float64
}

func (f fakeProbe) Consecutive(context.Context, string, string) (int, time.Time, bool, error) {
	return f.failures, time.Now(), f.ran, nil
}

func (f fakeProbe) Window(context.Context, string, string, time.Duration) (int, float64, *float64, error) {
	return f.checks, f.uptime, f.p95, nil
}

func TestEvaluateProbe(t *testing.T) {
	ctx := context.Background()
	r := base()
	r.Kind, r.Op, r.Threshold = KindProbe, ">=", 3
	r.Config = Config{Probe: "123e4567-e89b-4a5b-8c6d-123456789abc", Metric: "failures", Service: "dropped"}
	if err := r.Validate(); err != nil {
		t.Fatal(err)
	}
	if r.Config.Service != "" {
		t.Fatal("fields of other kinds must be cleared")
	}
	e := &Evaluator{}
	if res := e.Evaluate(ctx, &r); res.Err == nil {
		t.Fatal("no probe source must surface as an error")
	}
	e.Probes = fakeProbe{}
	if res := e.Evaluate(ctx, &r); res.Err != nil || res.HasData {
		t.Fatalf("a probe that never ran must be nodata: %+v", res)
	}
	e.Probes = fakeProbe{ran: true, failures: 3}
	if res := e.Evaluate(ctx, &r); !res.HasData || !r.Breached(res.Value) {
		t.Fatalf("3 failures in a row must breach >= 3: %+v", res)
	}
	e.Probes = fakeProbe{ran: true, failures: 0}
	if res := e.Evaluate(ctx, &r); !res.HasData || r.Breached(res.Value) {
		t.Fatalf("a passing probe must not breach: %+v", res)
	}

	r.Config.Metric, r.Op, r.Threshold = "uptime", "<", 99
	e.Probes = fakeProbe{checks: 60, uptime: 95}
	if res := e.Evaluate(ctx, &r); !res.HasData || res.Value != 95 || !r.Breached(res.Value) {
		t.Fatalf("uptime 95%% < 99%% must breach: %+v", res)
	}
	r.Config.Metric, r.Op, r.Threshold = "latency_p95", ">", 500
	e.Probes = fakeProbe{checks: 60, uptime: 0}
	if res := e.Evaluate(ctx, &r); res.HasData {
		t.Fatalf("no passed check means no latency: %+v", res)
	}
	p := 812.0
	e.Probes = fakeProbe{checks: 60, uptime: 100, p95: &p}
	if res := e.Evaluate(ctx, &r); !res.HasData || res.Value != 812 || !r.Breached(res.Value) {
		t.Fatalf("p95 812 > 500 must breach: %+v", res)
	}

	bad := r
	bad.Config = Config{Probe: "nope", Metric: "uptime"}
	if bad.Validate() == nil {
		t.Fatal("a probe rule needs a probe id")
	}
	bad.Config = Config{Probe: r.Config.Probe, Metric: "error_rate"}
	if bad.Validate() == nil {
		t.Fatal("unknown probe metric must be refused")
	}
}

func TestEvaluateLLM(t *testing.T) {
	var queries []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		q := r.Form.Get("query")
		queries = append(queries, r.URL.Path+" "+q)
		switch {
		case strings.Contains(q, "quantile"):
			_, _ = io.WriteString(w, `{"p50":"1000000000","p95":"4200000000","p99":"NaN"}`+"\n")
		case strings.Contains(q, "nothing"):
		default:
			// 1M input and 100k output tokens on Opus 5.5 and an unpriced model.
			_, _ = io.WriteString(w, `{"span_attr:gen_ai.response.model":"claude-opus-5-5","calls":"40","errors":"2","t0":"1000000","t2":"100000"}`+"\n")
			_, _ = io.WriteString(w, `{"span_attr:gen_ai.request.model":"in-house","calls":"10","errors":"3","t0":"500","t2":"NaN"}`+"\n")
		}
	}))
	defer srv.Close()
	e := &Evaluator{HTTP: srv.Client(), URL: func(c backends.Component, tenant string) string { return srv.URL + "/" + c.Name + "/" + tenant }}
	ctx := context.Background()
	r := base()
	r.TenantID, r.Kind, r.Op, r.Threshold, r.Environment = "abcdefgh", KindLLM, ">", 5, "production"
	r.Config = Config{Metric: "cost", Service: "support-bot", Operation: "dropped"}
	if err := r.Validate(); err != nil || r.Config.Operation != "" {
		t.Fatalf("validate: %v %+v", err, r.Config)
	}
	if res := e.Evaluate(ctx, &r); res.Err != nil || !res.HasData || res.Value != 6 || !r.Breached(res.Value) {
		t.Fatalf("cost 4 + 2 = 6 must breach 5: %+v", res)
	}
	if !strings.HasPrefix(queries[0], "/traces/abcdefgh/select/logsql/query") || !strings.Contains(queries[0], `"resource_attr:service.name":="support-bot"`) || !strings.Contains(queries[0], `"resource_attr:deployment.environment.name":="production"`) {
		t.Fatalf("query %s", queries[0])
	}
	// The account's prices win over the list price.
	e.LLMPrices = func(context.Context, string) (llm.Catalog, error) {
		return llm.NewCatalog([]llm.Price{{Model: "in-house", Input: 1e6, Output: 0}}), nil
	}
	if res := e.Evaluate(ctx, &r); res.Value != 6+500 {
		t.Fatalf("custom price: %+v", res)
	}
	r.Config.Metric = "tokens"
	if res := e.Evaluate(ctx, &r); res.Value != 1100500 {
		t.Fatalf("tokens: %+v", res)
	}
	r.Config.Metric = "error_rate"
	if res := e.Evaluate(ctx, &r); res.Value != 0.1 {
		t.Fatalf("error rate 5/50: %+v", res)
	}
	r.Config.Metric = "latency_p95"
	if res := e.Evaluate(ctx, &r); !res.HasData || res.Value != 4200 {
		t.Fatalf("p95 ms: %+v", res)
	}
	r.Config.Metric, r.Config.Model = "calls", "nothing"
	if res := e.Evaluate(ctx, &r); !res.HasData || res.Value != 0 {
		t.Fatalf("no calls is zero calls: %+v", res)
	}
	r.Config.Metric = "error_rate"
	if res := e.Evaluate(ctx, &r); res.HasData {
		t.Fatalf("no calls is no error rate: %+v", res)
	}
	bad := r
	bad.Config = Config{Metric: "uptime"}
	if bad.Validate() == nil {
		t.Fatal("unknown llm metric must be refused")
	}
	bad.Config = Config{Metric: "cost", Model: `x"y`}
	if bad.Validate() == nil {
		t.Fatal("quoted model must be refused")
	}
}
