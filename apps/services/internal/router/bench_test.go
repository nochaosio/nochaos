package router

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

// noContent answers every forward in memory, so the benchmarks measure the
// router and not the loopback network.
type noContent struct{}

func (noContent) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.Body != nil {
		_, _ = io.Copy(io.Discard, r.Body)
		_ = r.Body.Close()
	}
	return &http.Response{StatusCode: http.StatusNoContent, Body: http.NoBody, Header: http.Header{}, Request: r}, nil
}

type discard struct{ h http.Header }

func (d *discard) Header() http.Header       { return d.h }
func (*discard) Write(b []byte) (int, error) { return len(b), nil }
func (*discard) WriteHeader(int)             {}

func benchRouter() *Router {
	rt := New(metrics.New())
	rt.Client = &http.Client{Transport: noContent{}}
	rt.Target = func(c backends.Component, tenant string) string { return "http://" + c.Name + "." + tenant }
	return rt
}

func benchServe(b *testing.B, rt *Router, path, tenant string, body []byte) {
	w := &discard{h: http.Header{}}
	b.ReportAllocs()
	b.SetBytes(int64(len(body)))
	for b.Loop() {
		req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(body))
		if tenant != "" {
			req.Header.Set(HeaderTenant, tenant)
		}
		req.Header.Set("Content-Type", "application/x-protobuf")
		rt.ServeHTTP(w, req)
	}
}

// Header mode: plain proxy of one tenant's traces.
func BenchmarkServeHTTPProxy(b *testing.B) {
	benchServe(b, benchRouter(), "/v1/traces", "aaaaaaaa", traceBody("ana@empresa.com"))
}

// Header mode with a data-control policy: decode, mask, re-encode.
func BenchmarkServeHTTPPrivacy(b *testing.B) {
	rt := benchRouter()
	withPolicy(rt, "")
	benchServe(b, rt, "/v1/traces", "aaaaaaaa", traceBody("ana@empresa.com"))
}

// Split mode: RED metrics of three tenants in one request.
func BenchmarkServeHTTPSplitMetrics(b *testing.B) {
	benchServe(b, benchRouter(), "/v1/metrics", "", redMetrics("aaaaaaaa", "bbbbbbbb", "cccccccc"))
}

// Rejections touch only the metrics.
func BenchmarkServeHTTPRejected(b *testing.B) {
	benchServe(b, benchRouter(), "/v1/traces", "", nil)
}
