package run

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestTracingOffByDefault(t *testing.T) {
	t.Setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "")
	t.Setenv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", "")
	shutdown, err := Tracing(context.Background(), "test")
	if err != nil || TracingEnabled() {
		t.Fatalf("tracing must stay off without an endpoint: %v", err)
	}
	_ = shutdown(context.Background())
	h := http.HandlerFunc(func(http.ResponseWriter, *http.Request) {})
	if Handler(h) == nil || Transport(nil) != http.DefaultTransport {
		t.Fatal("no-op wrappers")
	}
}

func TestTracingPropagates(t *testing.T) {
	var got string
	backend := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { got = r.Header.Get("traceparent") }))
	defer backend.Close()
	collector := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	defer collector.Close()
	t.Setenv("OTEL_EXPORTER_OTLP_ENDPOINT", collector.URL)
	shutdown, err := Tracing(context.Background(), "test")
	if err != nil || !TracingEnabled() {
		t.Fatalf("tracing: %v", err)
	}
	defer shutdown(context.Background())
	defer tracing.Store(false)
	client := &http.Client{Transport: Transport(nil)}
	h := Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		req, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, backend.URL, nil)
		resp, err := client.Do(req)
		if err == nil {
			resp.Body.Close()
		}
	}))
	h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/api/x", nil))
	if len(got) != 55 {
		t.Fatalf("outgoing call must carry the trace context, got %q", got)
	}
}
