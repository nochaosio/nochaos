// Go não tem agente zero-code oficial dentro do processo: instrumentação
// MANUAL com o SDK (otelhttp no servidor e no cliente, redisotel, ponte
// otelslog para os logs, que leva trace_id/span_id do contexto).
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/redis/go-redis/extra/redisotel/v9"
	"github.com/redis/go-redis/v9"
	"go.opentelemetry.io/contrib/bridges/otelslog"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/exporters/otlp/otlplog/otlploghttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/log/global"
	"go.opentelemetry.io/otel/propagation"
	sdklog "go.opentelemetry.io/otel/sdk/log"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
)

func main() {
	ctx := context.Background()
	res, _ := resource.New(ctx, resource.WithFromEnv(), resource.WithTelemetrySDK(), resource.WithHost())
	te, err := otlptracehttp.New(ctx)
	must(err)
	tp := sdktrace.NewTracerProvider(sdktrace.WithBatcher(te, sdktrace.WithBatchTimeout(500*time.Millisecond)), sdktrace.WithResource(res))
	otel.SetTracerProvider(tp)
	otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(propagation.TraceContext{}, propagation.Baggage{}))
	me, err := otlpmetrichttp.New(ctx)
	must(err)
	mp := sdkmetric.NewMeterProvider(sdkmetric.WithReader(sdkmetric.NewPeriodicReader(me, sdkmetric.WithInterval(5*time.Second))), sdkmetric.WithResource(res))
	otel.SetMeterProvider(mp)
	le, err := otlploghttp.New(ctx)
	must(err)
	lp := sdklog.NewLoggerProvider(sdklog.WithProcessor(sdklog.NewBatchProcessor(le, sdklog.WithExportInterval(500*time.Millisecond))), sdklog.WithResource(res))
	global.SetLoggerProvider(lp)
	log := otelslog.NewLogger("qa.go")
	counter, _ := otel.Meter("qa.go").Int64Counter("qa.requests")

	rdb := redis.NewClient(&redis.Options{Addr: "qa-langs-redis:6379"})
	must(redisotel.InstrumentTracing(rdb))
	client := &http.Client{Transport: otelhttp.NewTransport(http.DefaultTransport), Timeout: 5 * time.Second}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /work", func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		i := r.URL.Query().Get("i")
		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, "http://qa-langs-downstream/", nil)
		if resp, err := client.Do(req); err == nil {
			resp.Body.Close()
		}
		rdb.Incr(ctx, "qa:go:manual")
		counter.Add(ctx, 1)
		log.InfoContext(ctx, "qa-work ok i="+i)
		w.Write([]byte(`{"ok":true}`))
	})
	mux.HandleFunc("GET /error", func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		i := r.URL.Query().Get("i")
		log.ErrorContext(ctx, "qa-work failed i="+i)
		e := errors.New(fmt.Sprintf("qa boom go i=%s", i))
		span := trace.SpanFromContext(ctx)
		span.RecordError(e, trace.WithStackTrace(true))
		span.SetStatus(codes.Error, e.Error())
		http.Error(w, e.Error(), http.StatusInternalServerError)
	})
	// otelhttp nomeia o span SERVER pelo padrão da rota ("GET /work").
	srv := &http.Server{Addr: ":8080", Handler: otelhttp.NewHandler(mux, "http.server", otelhttp.WithSpanNameFormatter(func(_ string, r *http.Request) string { return r.Method + " " + r.URL.Path }))}
	go srv.ListenAndServe()
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGTERM, os.Interrupt)
	<-sig
	sctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	srv.Shutdown(sctx)
	tp.Shutdown(sctx)
	mp.Shutdown(sctx)
	lp.Shutdown(sctx)
	slog.Info("bye")
}

func must(err error) {
	if err != nil {
		panic(err)
	}
}
