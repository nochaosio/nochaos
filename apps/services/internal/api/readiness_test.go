package api

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/redis/go-redis/v9"
)

func quietServer() *Server { return &Server{log: slog.New(slog.NewTextHandler(io.Discard, nil))} }

// /readyz stays 503 while Redis is unreachable and turns 200 once it answers;
// a later outage does not flip it back (no cascade out of the Service).
func TestReadyzWaitsForRedisOnce(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ln.Addr().String()
	ln.Close() // nothing listens yet: connection refused
	s := quietServer()
	s.rdb = redis.NewClient(&redis.Options{Addr: addr, DialTimeout: 200 * time.Millisecond, MaxRetries: -1})
	defer s.rdb.Close()

	code := func() int {
		rec := httptest.NewRecorder()
		s.readyz(rec, httptest.NewRequest(http.MethodGet, "/readyz", nil))
		return rec.Code
	}
	if s.depsOnce(context.Background()) || code() != http.StatusServiceUnavailable {
		t.Fatalf("ready with redis down: %d", code())
	}

	// A minimal Redis: answer PING with +PONG.
	srv, err := net.Listen("tcp", addr)
	if err != nil {
		t.Skip("port taken meanwhile:", err)
	}
	defer srv.Close()
	go func() {
		for {
			c, err := srv.Accept()
			if err != nil {
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				buf := make([]byte, 512)
				for {
					n, err := c.Read(buf)
					if err != nil {
						return
					}
					// One reply per pipelined command (each starts with '*').
					for _, cmd := range strings.Split(string(buf[:n]), "*")[1:] {
						switch up := strings.ToUpper(cmd); {
						case strings.Contains(up, "HELLO"):
							fmt.Fprint(c, "-ERR unknown command 'HELLO'\r\n") // like Redis 5
						case strings.Contains(up, "CLIENT"):
							fmt.Fprint(c, "+OK\r\n")
						default:
							fmt.Fprint(c, "+PONG\r\n")
						}
					}
				}
			}(c)
		}
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	s.waitDeps(ctx, 50*time.Millisecond)
	if code() != http.StatusOK {
		t.Fatalf("not ready after redis answered: %d", code())
	}
	srv.Close()
	if code() != http.StatusOK {
		t.Fatal("readiness must not drop after the first success")
	}
}

func TestDependencyDownAnswers503(t *testing.T) {
	for _, err := range []error{
		&net.OpError{Op: "dial", Net: "tcp", Err: syscall.ECONNREFUSED},
		fmt.Errorf("session: %w", syscall.ECONNREFUSED),
		&pgconn.ConnectError{},
	} {
		if !dependencyDown(err) {
			t.Fatalf("%T %v not seen as a dependency outage", err, err)
		}
	}
	if dependencyDown(errors.New("duplicate key")) || dependencyDown(nil) {
		t.Fatal("ordinary errors are not outages")
	}
	s := quietServer()
	rec := httptest.NewRecorder()
	s.internalError(rec, &net.OpError{Op: "dial", Net: "tcp", Err: syscall.ECONNREFUSED})
	if rec.Code != http.StatusServiceUnavailable || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("code %d retry-after %q", rec.Code, rec.Header().Get("Retry-After"))
	}
	rec = httptest.NewRecorder()
	s.internalError(rec, errors.New("boom"))
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("other errors stay 500, got %d", rec.Code)
	}
}
