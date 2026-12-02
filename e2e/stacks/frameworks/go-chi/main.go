// The common endpoint contract of the framework test apps (stacks/frameworks/README.md).
// Manual SDK: Go has no agent, so the app wires OTLP/HTTP exporters for traces, metrics
// and logs itself and instruments chi (otelhttp), go-redis (redisotel), database/sql
// over pgx (otelsql) and the MongoDB driver (otelmongo).
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/XSAM/otelsql"
	"github.com/go-chi/chi/v5"
	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/redis/go-redis/extra/redisotel/v9"
	"github.com/redis/go-redis/v9"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
	"go.opentelemetry.io/contrib/bridges/otelslog"
	"go.opentelemetry.io/contrib/instrumentation/go.mongodb.org/mongo-driver/v2/mongo/otelmongo"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/exporters/otlp/otlplog/otlploghttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/propagation"
	sdklog "go.opentelemetry.io/otel/sdk/log"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.26.0"
	"go.opentelemetry.io/otel/trace"
)

const name = "tf-go-chi"

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

func setupOTel(ctx context.Context) (func(context.Context) error, error) {
	res, err := resource.New(ctx, resource.WithFromEnv(), resource.WithTelemetrySDK(), resource.WithAttributes(semconv.ServiceName(name)))
	if err != nil {
		return nil, err
	}
	te, err := otlptracehttp.New(ctx)
	if err != nil {
		return nil, err
	}
	me, err := otlpmetrichttp.New(ctx)
	if err != nil {
		return nil, err
	}
	le, err := otlploghttp.New(ctx)
	if err != nil {
		return nil, err
	}
	tp := sdktrace.NewTracerProvider(sdktrace.WithBatcher(te), sdktrace.WithResource(res))
	mp := sdkmetric.NewMeterProvider(sdkmetric.WithReader(sdkmetric.NewPeriodicReader(me, sdkmetric.WithInterval(15*time.Second))), sdkmetric.WithResource(res))
	lp := sdklog.NewLoggerProvider(sdklog.WithProcessor(sdklog.NewBatchProcessor(le)), sdklog.WithResource(res))
	otel.SetTracerProvider(tp)
	otel.SetMeterProvider(mp)
	otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(propagation.TraceContext{}, propagation.Baggage{}))
	slog.SetDefault(otelslog.NewLogger(name, otelslog.WithLoggerProvider(lp)))
	return func(ctx context.Context) error {
		return errors.Join(tp.Shutdown(ctx), mp.Shutdown(ctx), lp.Shutdown(ctx))
	}, nil
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func main() {
	ctx := context.Background()
	shutdown, err := setupOTel(ctx)
	if err != nil {
		panic(err)
	}
	defer func() { _ = shutdown(ctx) }()

	rdb := redis.NewClient(&redis.Options{Addr: env("REDIS_ADDR", "tf-redis:6379")})
	if err := redisotel.InstrumentTracing(rdb); err != nil {
		panic(err)
	}
	db, err := otelsql.Open("pgx", env("DATABASE_URL", "postgres://tf:tf@tf-postgres:5432/shop"), otelsql.WithAttributes(semconv.DBSystemPostgreSQL, semconv.ServerAddress("tf-postgres"), semconv.ServerPort(5432)), otelsql.WithSpanOptions(otelsql.SpanOptions{OmitConnResetSession: true, OmitConnPrepare: true, OmitRows: true, OmitConnectorConnect: true}))
	if err != nil {
		panic(err)
	}
	if _, err := db.ExecContext(ctx, "CREATE TABLE IF NOT EXISTS visits (id SERIAL PRIMARY KEY, app TEXT NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now())"); err != nil {
		panic(err)
	}
	mc, err := mongo.Connect(options.Client().ApplyURI(env("MONGO_URL", "mongodb://tf-mongo:27017")).SetMonitor(otelmongo.NewMonitor()))
	if err != nil {
		panic(err)
	}
	visits := mc.Database("shop").Collection("visits")
	counter, _ := otel.Meter(name).Int64Counter("tf_custom_total")
	var custom int64
	client := &http.Client{Transport: otelhttp.NewTransport(http.DefaultTransport), Timeout: 30 * time.Second}

	redisHit := func(ctx context.Context) (string, error) {
		if err := rdb.Set(ctx, "tf:"+name, "hit", 0).Err(); err != nil {
			return "", err
		}
		return rdb.Get(ctx, "tf:"+name).Result()
	}
	dbHit := func(ctx context.Context) (int64, error) {
		if _, err := db.ExecContext(ctx, "INSERT INTO visits(app) VALUES ($1)", name); err != nil {
			return 0, err
		}
		var n int64
		err := db.QueryRowContext(ctx, "SELECT count(*) FROM visits WHERE app = $1", name).Scan(&n)
		return n, err
	}
	mongoHit := func(ctx context.Context) (int64, error) {
		if _, err := visits.InsertOne(ctx, bson.M{"app": name}); err != nil {
			return 0, err
		}
		return visits.CountDocuments(ctx, bson.M{"app": name})
	}
	fail := func(w http.ResponseWriter, r *http.Request, err error) {
		span := trace.SpanFromContext(r.Context())
		span.RecordError(err)
		span.SetStatus(codes.Error, err.Error())
		slog.ErrorContext(r.Context(), "request failed", "error", err)
		writeJSON(w, 500, map[string]any{"error": err.Error()})
	}

	r := chi.NewRouter()
	r.Get("/ok", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]any{"ok": true, "app": name})
	})
	r.Get("/redis", func(w http.ResponseWriter, r *http.Request) {
		v, err := redisHit(r.Context())
		if err != nil {
			fail(w, r, err)
			return
		}
		writeJSON(w, 200, map[string]any{"value": v})
	})
	r.Get("/db", func(w http.ResponseWriter, r *http.Request) {
		n, err := dbHit(r.Context())
		if err != nil {
			fail(w, r, err)
			return
		}
		writeJSON(w, 200, map[string]any{"count": n})
	})
	r.Get("/mongo", func(w http.ResponseWriter, r *http.Request) {
		n, err := mongoHit(r.Context())
		if err != nil {
			fail(w, r, err)
			return
		}
		writeJSON(w, 200, map[string]any{"count": n})
	})
	r.Get("/all", func(w http.ResponseWriter, r *http.Request) {
		v, err1 := redisHit(r.Context())
		n, err2 := dbHit(r.Context())
		m, err3 := mongoHit(r.Context())
		if err := errors.Join(err1, err2, err3); err != nil {
			fail(w, r, err)
			return
		}
		writeJSON(w, 200, map[string]any{"redis": v, "db": n, "mongo": m})
	})
	r.Get("/error", func(w http.ResponseWriter, r *http.Request) { fail(w, r, errors.New("tf: injected failure")) })
	r.Get("/slow", func(w http.ResponseWriter, r *http.Request) {
		ms, _ := strconv.Atoi(r.URL.Query().Get("ms"))
		if ms == 0 {
			ms = 500
		}
		time.Sleep(time.Duration(ms) * time.Millisecond)
		writeJSON(w, 200, map[string]any{"slept_ms": ms})
	})
	r.Get("/log", func(w http.ResponseWriter, r *http.Request) {
		msg := r.URL.Query().Get("msg")
		if msg == "" {
			msg = "tf log line"
		}
		level := r.URL.Query().Get("level")
		switch level {
		case "error":
			slog.ErrorContext(r.Context(), msg)
		case "warn":
			slog.WarnContext(r.Context(), msg)
		default:
			level = "info"
			slog.InfoContext(r.Context(), msg)
		}
		writeJSON(w, 200, map[string]any{"logged": level})
	})
	r.Get("/chain", func(w http.ResponseWriter, r *http.Request) {
		req, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, r.URL.Query().Get("to"), nil)
		resp, err := client.Do(req)
		if err != nil {
			fail(w, r, err)
			return
		}
		resp.Body.Close()
		writeJSON(w, 200, map[string]any{"downstream": resp.StatusCode})
	})
	r.Get("/metric", func(w http.ResponseWriter, r *http.Request) {
		n, _ := strconv.ParseInt(r.URL.Query().Get("n"), 10, 64)
		if n == 0 {
			n = 1
		}
		counter.Add(r.Context(), n)
		custom += n
		writeJSON(w, 200, map[string]any{"custom": custom})
	})
	// otelhttp names server spans after the route pattern (chi fills it after routing).
	h := otelhttp.NewHandler(r, "server", otelhttp.WithSpanNameFormatter(func(_ string, r *http.Request) string {
		if rc := chi.RouteContext(r.Context()); rc != nil && rc.RoutePattern() != "" {
			return r.Method + " " + rc.RoutePattern()
		}
		return r.Method + " " + r.URL.Path
	}))
	fmt.Println(name, "listening on :8080")
	if err := http.ListenAndServe(":8080", h); err != nil {
		panic(err)
	}
}
