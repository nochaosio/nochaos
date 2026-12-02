package run

import (
	"context"
	"net/http"
	"os"
	"sync/atomic"

	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
)

// Platform self-observability (docs/decisions.md D30): the services trace their own
// HTTP work to the platform VictoriaTraces. Tracing is on only when
// OTEL_EXPORTER_OTLP_ENDPOINT (or _TRACES_ENDPOINT) is set; sampling follows
// OTEL_TRACES_SAMPLER / OTEL_TRACES_SAMPLER_ARG.

var (
	tracing     atomic.Bool
	serviceName atomic.Value
)

// TracingEnabled reports whether Tracing installed an exporter.
func TracingEnabled() bool { return tracing.Load() }

// Tracing installs the global tracer provider and returns its shutdown.
func Tracing(ctx context.Context, service string) (func(context.Context) error, error) {
	if os.Getenv("OTEL_EXPORTER_OTLP_ENDPOINT") == "" && os.Getenv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT") == "" {
		return func(context.Context) error { return nil }, nil
	}
	exp, err := otlptracehttp.New(ctx)
	if err != nil {
		return nil, err
	}
	res, err := resource.Merge(resource.Default(), resource.NewSchemaless(
		attribute.String("service.name", service),
		attribute.String("service.namespace", "nochaos"),
	))
	if err != nil {
		return nil, err
	}
	tp := sdktrace.NewTracerProvider(sdktrace.WithBatcher(exp), sdktrace.WithResource(res))
	otel.SetTracerProvider(tp)
	otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(propagation.TraceContext{}, propagation.Baggage{}))
	serviceName.Store(service)
	tracing.Store(true)
	return tp.Shutdown, nil
}

// skip keeps probes and scrapes out of the traces.
func skip(r *http.Request) bool { return r.URL.Path != "/healthz" && r.URL.Path != "/metrics" }

// Handler traces incoming requests when tracing is on.
func Handler(h http.Handler) http.Handler {
	if !tracing.Load() {
		return h
	}
	name, _ := serviceName.Load().(string)
	return otelhttp.NewHandler(h, name, otelhttp.WithFilter(skip),
		otelhttp.WithSpanNameFormatter(func(_ string, r *http.Request) string {
			if r.Pattern != "" {
				return r.Pattern
			}
			return r.Method
		}))
}

// Transport traces outgoing requests (and propagates the context) when
// tracing is on.
func Transport(rt http.RoundTripper) http.RoundTripper {
	if rt == nil {
		rt = http.DefaultTransport
	}
	if !tracing.Load() {
		return rt
	}
	return otelhttp.NewTransport(rt)
}
