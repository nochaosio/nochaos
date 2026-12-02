// go-pricing: Go service with MANUAL OpenTelemetry instrumentation (SDK
// wired in code): otelhttp server middleware, redisotel for go-redis, a
// manual INTERNAL span with business attributes, a custom counter and
// histogram, and logs through the otelslog bridge. Exports OTLP over gRPC to
// a local collector agent (OTEL_EXPORTER_OTLP_ENDPOINT), which forwards to
// the platform: the "app -> agent collector -> platform" topology.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"hash/fnv"
	"log"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"time"

	"github.com/redis/go-redis/extra/redisotel/v9"
	"github.com/redis/go-redis/v9"
	"go.opentelemetry.io/contrib/bridges/otelslog"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/exporters/otlp/otlplog/otlploggrpc"
	"go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetricgrpc"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracegrpc"
	"go.opentelemetry.io/otel/metric"
	"go.opentelemetry.io/otel/propagation"
	sdklog "go.opentelemetry.io/otel/sdk/log"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
)

func setup(ctx context.Context) (func(context.Context), error) {
	res, err := resource.New(ctx, resource.WithFromEnv(), resource.WithTelemetrySDK(), resource.WithHost())
	if err != nil {
		return nil, err
	}
	te, err := otlptracegrpc.New(ctx)
	if err != nil {
		return nil, err
	}
	tp := sdktrace.NewTracerProvider(sdktrace.WithBatcher(te), sdktrace.WithResource(res))
	me, err := otlpmetricgrpc.New(ctx)
	if err != nil {
		return nil, err
	}
	mp := sdkmetric.NewMeterProvider(sdkmetric.WithReader(sdkmetric.NewPeriodicReader(me, sdkmetric.WithInterval(10*time.Second))), sdkmetric.WithResource(res))
	le, err := otlploggrpc.New(ctx)
	if err != nil {
		return nil, err
	}
	lp := sdklog.NewLoggerProvider(sdklog.WithProcessor(sdklog.NewBatchProcessor(le)), sdklog.WithResource(res))
	otel.SetTracerProvider(tp)
	otel.SetMeterProvider(mp)
	otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(propagation.TraceContext{}, propagation.Baggage{}))
	return func(c context.Context) {
		_ = tp.Shutdown(c)
		_ = mp.Shutdown(c)
		_ = lp.Shutdown(c)
	}, setLogger(lp)
}

var logger *slog.Logger

func setLogger(lp *sdklog.LoggerProvider) error {
	logger = otelslog.NewLogger("go-pricing", otelslog.WithLoggerProvider(lp))
	return nil
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	shutdown, err := setup(ctx)
	if err != nil {
		log.Fatalf("otel setup: %v", err)
	}
	defer shutdown(context.Background())

	rdb := redis.NewClient(&redis.Options{Addr: envOr("REDIS_ADDR", "redis:6379")})
	if err := redisotel.InstrumentTracing(rdb); err != nil {
		log.Fatalf("redisotel: %v", err)
	}
	tracer := otel.Tracer("go-pricing")
	meter := otel.Meter("go-pricing")
	quotes, _ := meter.Int64Counter("pricing.quotes", metric.WithDescription("price quotes served"))
	compute, _ := meter.Float64Histogram("pricing.compute.duration", metric.WithUnit("ms"))

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, "ok") })
	mux.HandleFunc("GET /price/{sku}", func(w http.ResponseWriter, r *http.Request) {
		sku := r.PathValue("sku")
		ctx, span := tracer.Start(r.Context(), "price.compute", trace.WithAttributes(attribute.String("app.sku", sku)))
		start := time.Now()
		h := fnv.New32a()
		_, _ = h.Write([]byte(sku))
		price := float64(h.Sum32()%9000+1000) / 100
		// A cheap "rules" lookup in Redis, traced by redisotel.
		rule, _ := rdb.Get(ctx, "rule:"+sku).Result()
		if rule == "" {
			_ = rdb.Set(ctx, "rule:"+sku, "standard", time.Minute).Err()
		}
		time.Sleep(time.Duration(5+h.Sum32()%20) * time.Millisecond)
		span.SetAttributes(attribute.Float64("app.price", price))
		span.End()
		quotes.Add(ctx, 1, metric.WithAttributes(attribute.String("rule", "standard")))
		compute.Record(ctx, float64(time.Since(start).Microseconds())/1000)
		logger.InfoContext(ctx, "priced", "sku", sku, "price", price)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"sku": sku, "price": price})
	})
	// The route is only known after the mux matched, so name the server span
	// (and set http.route) there; otelhttp starts it with the method only.
	routed := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h, pattern := mux.Handler(r)
		if pattern != "" {
			route := pattern
			if i := strings.IndexByte(pattern, ' '); i >= 0 {
				route = pattern[i+1:]
			}
			span := trace.SpanFromContext(r.Context())
			span.SetName(r.Method + " " + route)
			span.SetAttributes(attribute.String("http.route", route))
		}
		h.ServeHTTP(w, r)
	})
	srv := &http.Server{Addr: ":8080", Handler: otelhttp.NewHandler(routed, "go-pricing", otelhttp.WithSpanNameFormatter(func(_ string, r *http.Request) string {
		return r.Method
	})), ReadHeaderTimeout: 5 * time.Second}
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(sctx)
	}()
	log.Printf("go-pricing on :8080")
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
}

func envOr(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}
