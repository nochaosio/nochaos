package api

import (
	"compress/gzip"
	"net/http"
	"strings"
	"sync"
)

// compressPrefixes are the read paths whose answers are large telemetry
// JSON (a thousand services is ~1.3 MB, ~10x smaller gzipped). Only these
// are compressed: nothing that carries a secret (tokens, keys, sessions,
// heartbeat ping tokens) is, so a compressed size never depends on one
// (BREACH), and streams and proxied UIs are left alone.
var compressPrefixes = []string{
	"/api/red/", "/api/servicegraph", "/api/servicemap", "/api/query/", "/api/traces", "/api/errors",
	"/api/events/", "/api/infra/", "/api/logs/", "/api/failure-patterns", "/api/anomalies",
	"/api/usage/history", "/api/alerts/history", "/api/llm/", "/api/dashboards", "/api/slos", "/api/rum/", "/api/internet-status",
}

const compressMin = 1024 // smaller answers are not worth the CPU

var gzPool = sync.Pool{New: func() any { w, _ := gzip.NewWriterLevel(nil, gzip.BestSpeed); return w }}

func compressible(r *http.Request) bool {
	if r.Method != http.MethodGet || !strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		return false
	}
	if strings.HasSuffix(r.URL.Path, "/stream") || strings.Contains(r.Header.Get("Accept"), "text/event-stream") {
		return false
	}
	for _, p := range compressPrefixes {
		if strings.HasPrefix(r.URL.Path, p) {
			return true
		}
	}
	return false
}

// compressJSON gzips the JSON answers of compressPrefixes for clients that
// accept it.
func compressJSON(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !compressible(r) {
			next.ServeHTTP(w, r)
			return
		}
		w.Header().Add("Vary", "Accept-Encoding")
		gw := &gzipWriter{ResponseWriter: w}
		defer gw.close()
		next.ServeHTTP(gw, r)
	})
}

// gzipWriter decides on the first bytes: compressed when the answer is JSON,
// has no encoding yet and is (or may be) larger than compressMin.
type gzipWriter struct {
	http.ResponseWriter
	status  int
	buf     []byte
	decided bool
	gz      *gzip.Writer
}

func (g *gzipWriter) WriteHeader(code int) {
	if g.status == 0 {
		g.status = code
	}
}

func (g *gzipWriter) Write(p []byte) (int, error) {
	if g.decided {
		if g.gz != nil {
			return g.gz.Write(p)
		}
		return g.ResponseWriter.Write(p)
	}
	g.buf = append(g.buf, p...)
	if len(g.buf) >= compressMin {
		g.decide(true)
	}
	return len(p), nil
}

func (g *gzipWriter) decide(large bool) {
	g.decided = true
	h := g.Header()
	ok := large && h.Get("Content-Encoding") == "" && strings.HasPrefix(h.Get("Content-Type"), "application/json") &&
		(g.status == 0 || g.status == http.StatusOK)
	if ok {
		h.Set("Content-Encoding", "gzip")
		h.Del("Content-Length")
		g.gz = gzPool.Get().(*gzip.Writer)
		g.gz.Reset(g.ResponseWriter)
	}
	if g.status != 0 {
		g.ResponseWriter.WriteHeader(g.status)
	}
	if len(g.buf) > 0 {
		if g.gz != nil {
			_, _ = g.gz.Write(g.buf)
		} else {
			_, _ = g.ResponseWriter.Write(g.buf)
		}
	}
	g.buf = nil
}

func (g *gzipWriter) close() {
	if !g.decided {
		g.decide(false)
	}
	if g.gz != nil {
		_ = g.gz.Close()
		gzPool.Put(g.gz)
		g.gz = nil
	}
}

// Unwrap lets http.ResponseController reach the real writer.
func (g *gzipWriter) Unwrap() http.ResponseWriter { return g.ResponseWriter }

// Flush sends what is buffered (a handler that streams keeps working).
func (g *gzipWriter) Flush() {
	if !g.decided {
		g.decide(len(g.buf) >= compressMin)
	}
	if g.gz != nil {
		_ = g.gz.Flush()
	}
	if f, ok := g.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}
