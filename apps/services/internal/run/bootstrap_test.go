package run

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

func TestMuxHealthzAndMetrics(t *testing.T) {
	metrics := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("oop_up 1\n")) })
	cases := []struct {
		name         string
		metrics      http.Handler
		method, path string
		code         int
		body         string
	}{
		{"healthz", metrics, "GET", "/healthz", 200, ""},
		{"healthz head", metrics, "HEAD", "/healthz", 200, ""},
		{"healthz post", metrics, "POST", "/healthz", 405, ""},
		{"metrics", metrics, "GET", "/metrics", 200, "oop_up 1\n"},
		{"no metrics handler", nil, "GET", "/metrics", 404, ""},
		{"no metrics healthz", nil, "GET", "/healthz", 200, ""},
		{"other path", metrics, "GET", "/x", 404, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			Mux(c.metrics).ServeHTTP(rec, httptest.NewRequest(c.method, c.path, nil))
			if rec.Code != c.code {
				t.Fatalf("code %d, want %d", rec.Code, c.code)
			}
			if c.code == 200 && rec.Body.String() != c.body {
				t.Fatalf("body %q, want %q", rec.Body.String(), c.body)
			}
		})
	}
}

func TestMuxKeepsCallerRoutes(t *testing.T) {
	mux := Mux(nil)
	mux.Handle("/", http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusTeapot) }))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "/check/x", nil))
	if rec.Code != http.StatusTeapot {
		t.Fatalf("code %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "/healthz", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("healthz %d", rec.Code)
	}
}

func TestRedisOptions(t *testing.T) {
	t.Setenv("REDIS_ADDR", "")
	t.Setenv("REDIS_PASSWORD", "")
	o := redisOptions(RedisTimeouts{})
	want := &redis.Options{Addr: "localhost:6379"}
	if o.Addr != want.Addr || o.Password != "" || o.DialTimeout != 0 || o.ReadTimeout != 0 || o.WriteTimeout != 0 {
		t.Fatalf("defaults: %+v", o)
	}

	t.Setenv("REDIS_ADDR", "redis.oop-platform.svc:6379")
	t.Setenv("REDIS_PASSWORD", "s3cret")
	o = redisOptions(RedisTimeouts{Dial: time.Second, Read: 500 * time.Millisecond, Write: 400 * time.Millisecond})
	if o.Addr != "redis.oop-platform.svc:6379" || o.Password != "s3cret" ||
		o.DialTimeout != time.Second || o.ReadTimeout != 500*time.Millisecond || o.WriteTimeout != 400*time.Millisecond {
		t.Fatalf("from env: %+v", o)
	}
	c := Redis(RedisTimeouts{Dial: 2 * time.Second})
	defer c.Close()
	if got := c.Options(); got.Addr != "redis.oop-platform.svc:6379" || got.DialTimeout != 2*time.Second {
		t.Fatalf("client options: %+v", got)
	}
}

func TestPostgresDSN(t *testing.T) {
	log := slog.New(slog.DiscardHandler)
	var got string
	connect := func(_ context.Context, dsn string) (*pgxpool.Pool, error) { got = dsn; return nil, nil }

	t.Setenv("DATABASE_URL", "")
	Postgres(context.Background(), log, connect, "postgres://oop:oop@localhost:5432/oop", "connect postgres")
	if got != "postgres://oop:oop@localhost:5432/oop" {
		t.Fatalf("default dsn %q", got)
	}
	t.Setenv("DATABASE_URL", "postgres://x@db/oop")
	Postgres(context.Background(), log, connect, "postgres://oop:oop@localhost:5432/oop", "connect postgres")
	if got != "postgres://x@db/oop" {
		t.Fatalf("env dsn %q", got)
	}
}

func TestTraceDisabledIsNoop(t *testing.T) {
	t.Setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "")
	t.Setenv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", "")
	var buf bytes.Buffer
	stop := Trace(context.Background(), slog.New(slog.NewJSONHandler(&buf, nil)), "test")
	stop()
	if buf.Len() != 0 {
		t.Fatalf("unexpected log: %s", buf.String())
	}
}

// A failed connect exits 1 after logging msg with the error, as main did.
func TestPostgresFatal(t *testing.T) {
	if os.Getenv("RUN_POSTGRES_FATAL") == "1" {
		log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
		Postgres(context.Background(), log, func(context.Context, string) (*pgxpool.Pool, error) {
			return nil, errors.New("refused")
		}, "", "connect postgres")
		return
	}
	// The test binary runs itself to observe the exit of a fatal path.
	cmd := exec.Command(os.Args[0], "-test.run=^TestPostgresFatal$") // nosemgrep: go.lang.security.audit.dangerous-exec-command.dangerous-exec-command
	cmd.Env = append(os.Environ(), "RUN_POSTGRES_FATAL=1")
	out, err := cmd.Output()
	var exit *exec.ExitError
	if !errors.As(err, &exit) || exit.ExitCode() != 1 {
		t.Fatalf("want exit 1, got %v", err)
	}
	if !strings.Contains(string(out), `"msg":"connect postgres","err":"refused"`) {
		t.Fatalf("log %s", out)
	}
}
