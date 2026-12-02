package router

import (
	"bytes"
	"compress/gzip"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"go.opentelemetry.io/collector/pdata/pmetric"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

type received struct {
	tenant, component, path string
	body                    []byte
}

func setup(t *testing.T, failTenant string) (*Router, *[]received) {
	var mu sync.Mutex
	got := &[]received{}
	var current struct{ tenant, comp string }
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		mu.Lock()
		*got = append(*got, received{r.Header.Get("X-Test-Tenant"), r.Header.Get("X-Test-Comp"), r.URL.RequestURI(), b})
		mu.Unlock()
		if r.Header.Get("X-Test-Tenant") == failTenant {
			w.WriteHeader(http.StatusServiceUnavailable)
		}
	}))
	t.Cleanup(backend.Close)
	_ = current
	rt := New(metrics.New())
	rt.Target = func(c backends.Component, tenant string) string { return backend.URL + "/" + c.Name + "/" + tenant }
	rt.Client = &http.Client{Transport: tagger{tr: http.DefaultTransport}}
	return rt, got
}

// scrape is the router's metrics exposition.
func scrape(rt *Router) string {
	rec := httptest.NewRecorder()
	rt.M.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	return rec.Body.String()
}

// tagger pulls tenant and component out of the test path into headers.
type tagger struct{ tr http.RoundTripper }

func (t tagger) RoundTrip(r *http.Request) (*http.Response, error) {
	parts := bytes.SplitN([]byte(r.URL.Path), []byte("/"), 4)
	r.Header.Set("X-Test-Comp", string(parts[1]))
	r.Header.Set("X-Test-Tenant", string(parts[2]))
	r.URL.Path = "/" + string(parts[3])
	return t.tr.RoundTrip(r)
}

func post(rt *Router, path, tenant string, body []byte) int {
	req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(body))
	if tenant != "" {
		req.Header.Set(HeaderTenant, tenant)
	}
	req.Header.Set("Content-Type", "application/x-protobuf")
	rec := httptest.NewRecorder()
	rt.ServeHTTP(rec, req)
	return rec.Code
}

func TestHeaderModeRoutesBySignal(t *testing.T) {
	rt, got := setup(t, "")
	want := map[string]string{
		"/v1/traces":  "traces /insert/opentelemetry/v1/traces",
		"/v1/logs":    "logs /insert/opentelemetry/v1/logs",
		"/v1/metrics": "metrics /opentelemetry/v1/metrics",
		"/v1/events":  "events /?query=INSERT+INTO+oop.events+FORMAT+JSONEachRow",
	}
	for p := range want {
		if c := post(rt, p, "abcdefgh", []byte("x")); c != 200 {
			t.Fatalf("%s: %d", p, c)
		}
	}
	if len(*got) != 4 {
		t.Fatalf("expected 4 forwards, got %d", len(*got))
	}
	for _, g := range *got {
		if g.tenant != "abcdefgh" {
			t.Errorf("wrong tenant: %+v", g)
		}
		found := false
		for _, w := range want {
			if w == g.component+" "+g.path {
				found = true
			}
		}
		if !found {
			t.Errorf("unexpected destination: %s %s", g.component, g.path)
		}
	}
}

func TestRejectsBadTenantAndPaths(t *testing.T) {
	rt, got := setup(t, "")
	if c := post(rt, "/v1/traces", "../evil", []byte("x")); c != 400 {
		t.Errorf("invalid tenant: %d", c)
	}
	if c := post(rt, "/v1/traces", "", []byte("x")); c != 400 {
		t.Errorf("traces without tenant: %d", c)
	}
	if c := post(rt, "/v1/profiles", "abcdefgh", []byte("x")); c != 404 {
		t.Errorf("unknown path: %d", c)
	}
	if len(*got) != 0 {
		t.Errorf("nothing should have been forwarded: %+v", *got)
	}
}

func TestGzipBodyOverLimitIsRejected(t *testing.T) {
	rt, got := setup(t, "")
	postGzip := func(n int) int {
		var buf bytes.Buffer
		gz := gzip.NewWriter(&buf)
		_, _ = gz.Write(make([]byte, n))
		_ = gz.Close()
		req := httptest.NewRequest(http.MethodPost, "/v1/traces", &buf)
		req.Header.Set(HeaderTenant, "abcdefgh")
		req.Header.Set("Content-Type", "application/x-protobuf")
		req.Header.Set("Content-Encoding", "gzip")
		rec := httptest.NewRecorder()
		rt.ServeHTTP(rec, req)
		return rec.Code
	}
	if c := postGzip(maxBody + 1); c != http.StatusRequestEntityTooLarge {
		t.Fatalf("decoded body over the limit: %d", c)
	}
	if len(*got) != 0 {
		t.Fatalf("a truncated body was forwarded")
	}
	if c := postGzip(maxBody); c != 200 {
		t.Fatalf("decoded body at the limit: %d", c)
	}
	if len(*got) != 1 || len((*got)[0].body) != maxBody {
		t.Fatalf("body at the limit not forwarded whole")
	}
}

func redMetrics(tenants ...string) []byte {
	md := pmetric.NewMetrics()
	for _, tn := range tenants {
		rm := md.ResourceMetrics().AppendEmpty()
		rm.Resource().Attributes().PutStr("service.name", "svc-"+tn)
		if tn != "" {
			rm.Resource().Attributes().PutStr(AttrTenant, tn)
		}
		m := rm.ScopeMetrics().AppendEmpty().Metrics().AppendEmpty()
		m.SetName("traces.span.metrics.calls")
		m.SetEmptySum().DataPoints().AppendEmpty().SetIntValue(1)
	}
	b, _ := (&pmetric.ProtoMarshaler{}).MarshalMetrics(md)
	return b
}

func TestSplitModeSeparatesTenantsAndStripsAttribute(t *testing.T) {
	rt, got := setup(t, "")
	if c := post(rt, "/v1/metrics", "", redMetrics("aaaaaaaa", "bbbbbbbb", "aaaaaaaa", "")); c != 200 {
		t.Fatalf("code %d", c)
	}
	if len(*got) != 2 {
		t.Fatalf("expected 2 tenants, got %d", len(*got))
	}
	for _, g := range *got {
		md, err := (&pmetric.ProtoUnmarshaler{}).UnmarshalMetrics(g.body)
		if err != nil {
			t.Fatal(err)
		}
		wantRes := map[string]int{"aaaaaaaa": 2, "bbbbbbbb": 1}[g.tenant]
		if md.ResourceMetrics().Len() != wantRes {
			t.Errorf("%s: %d resources", g.tenant, md.ResourceMetrics().Len())
		}
		for i := 0; i < md.ResourceMetrics().Len(); i++ {
			attrs := md.ResourceMetrics().At(i).Resource().Attributes()
			if _, ok := attrs.Get(AttrTenant); ok {
				t.Error("tenant.id should be removed")
			}
			if sn, _ := attrs.Get("service.name"); sn.AsString() != "svc-"+g.tenant {
				t.Errorf("data from another tenant leaked: %s into %s", sn.AsString(), g.tenant)
			}
		}
	}
}

func TestBackendFailureAsksForRetry(t *testing.T) {
	rt, _ := setup(t, "bbbbbbbb")
	if c := post(rt, "/v1/logs", "bbbbbbbb", []byte("x")); c != 503 {
		t.Errorf("down backend should return 503 for retry: %d", c)
	}
	if c := post(rt, "/v1/metrics", "", redMetrics("aaaaaaaa", "bbbbbbbb")); c != 503 {
		t.Errorf("split with one tenant down: %d", c)
	}
}

func TestSplitEventsByTenantField(t *testing.T) {
	rt, got := setup(t, "")
	body := []byte(`{"tenant_id":"aaaaaaaa","event_type":"signup","body":"{}"}
{"tenant_id":"bbbbbbbb","event_type":"click","body":"{}"}
{"tenant_id":"../x","event_type":"bad","body":"{}"}
not json
{"tenant_id":"aaaaaaaa","event_type":"login","body":"{}"}
`)
	if c := post(rt, "/v1/events", "", body); c != 200 {
		t.Fatalf("code %d", c)
	}
	if len(*got) != 2 {
		t.Fatalf("expected 2 tenants, got %d", len(*got))
	}
	for _, g := range *got {
		lines := bytes.Count(g.body, []byte("\n"))
		want := map[string]int{"aaaaaaaa": 2, "bbbbbbbb": 1}[g.tenant]
		if lines != want || bytes.Contains(g.body, []byte("tenant_id")) {
			t.Errorf("%s: %d lines, body %s", g.tenant, lines, g.body)
		}
	}
}

func TestSplitDropsPermanentFailureOfOneTenant(t *testing.T) {
	var got []string
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = append(got, r.URL.Path)
		if bytes.Contains([]byte(r.URL.Path), []byte("bbbbbbbb")) {
			w.WriteHeader(http.StatusBadRequest) // e.g. ClickHouse rejects that tenant's rows
		}
	}))
	defer backend.Close()
	rt := New(metrics.New())
	rt.Target = func(c backends.Component, tenant string) string { return backend.URL + "/" + tenant }
	body := []byte("{\"tenant_id\":\"aaaaaaaa\",\"event_type\":\"a\"}\n{\"tenant_id\":\"bbbbbbbb\",\"event_type\":\"b\"}\n")
	if c := post(rt, "/v1/events", "", body); c != 200 {
		t.Fatalf("a permanent error of one tenant must not fail the batch: %d", c)
	}
	if len(got) != 2 {
		t.Fatalf("both tenants should be attempted: %v", got)
	}
}

// A shared dev stack without a component: its signal is acknowledged and
// dropped (no retry storm), the others are still delivered.
func TestSignalOfComponentNotDeployedIsDropped(t *testing.T) {
	if err := backends.Configure("traces=http://traces:10428,metrics=http://metrics:8428"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = backends.Configure("") })
	rt, got := setup(t, "")
	if code := post(rt, "/v1/logs", "abcdefgh", []byte("x")); code != http.StatusOK {
		t.Fatalf("logs not deployed: %d", code)
	}
	if code := post(rt, "/v1/events", "", []byte(`{"tenant_id":"abcdefgh"}`)); code != http.StatusOK {
		t.Fatalf("events not deployed: %d", code)
	}
	if len(*got) != 0 {
		t.Fatalf("dropped signals reached a backend: %v", *got)
	}
	if !strings.Contains(scrape(rt), `oop_router_dropped_total{reason="not_deployed"} 2`) {
		t.Fatalf("not-deployed drops not counted by reason:\n%s", scrape(rt))
	}
	if code := post(rt, "/v1/traces", "abcdefgh", []byte("x")); code != http.StatusOK || len(*got) != 1 || (*got)[0].component != "traces" {
		t.Fatalf("deployed signal: %d %v", code, *got)
	}
}

func TestRemovedPaidTenantDropsDelayedDelivery(t *testing.T) {
	rt, got := setup(t, "")
	rt.AcceptTenant = func(context.Context, string) (bool, error) { return false, nil }
	if code := post(rt, "/v1/logs", "abcdefgh", nil); code != 200 {
		t.Fatal(code)
	}
	if len(*got) != 0 {
		t.Fatal("forwarded removed tenant")
	}
	// The safety net behind authz's 403 is counted by reason (#95.6).
	if !strings.Contains(scrape(rt), `oop_router_dropped_total{reason="tenant_inactive"} 1`) {
		t.Fatalf("inactive drop not counted by reason:\n%s", scrape(rt))
	}
	rt.AcceptTenant = func(context.Context, string) (bool, error) { return false, fmt.Errorf("state unavailable") }
	if code := post(rt, "/v1/logs", "abcdefgh", nil); code != 503 {
		t.Fatal(code)
	}
	if len(*got) != 0 {
		t.Fatal("forwarded during state outage")
	}
}
