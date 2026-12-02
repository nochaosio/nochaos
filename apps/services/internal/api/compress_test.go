package api

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func jsonHandler(body string, status int) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	})
}

func TestCompressJSONGzipsLargeTelemetryAnswers(t *testing.T) {
	big := `{"services":[` + strings.Repeat(`{"service":"checkout","rps":1.5},`, 200) + `{}]}`
	req := httptest.NewRequest(http.MethodGet, "/api/red/services?range=1h", nil)
	req.Header.Set("Accept-Encoding", "gzip, br")
	rec := httptest.NewRecorder()
	compressJSON(jsonHandler(big, 200)).ServeHTTP(rec, req)
	if rec.Header().Get("Content-Encoding") != "gzip" || rec.Header().Get("Vary") != "Accept-Encoding" {
		t.Fatalf("headers: %v", rec.Header())
	}
	zr, err := gzip.NewReader(rec.Body)
	if err != nil {
		t.Fatal(err)
	}
	got, _ := io.ReadAll(zr)
	if string(got) != big {
		t.Fatal("body changed by compression")
	}
}

func TestCompressJSONLeavesTheRestAlone(t *testing.T) {
	big := `{"x":"` + strings.Repeat("a", 4000) + `"}`
	cases := []struct {
		name, path, enc string
		status          int
		body            string
	}{
		{"secrets are never compressed", "/api/heartbeats", "gzip", 200, big},
		{"tokens", "/api/tokens", "gzip", 200, big},
		{"client without gzip", "/api/red/services", "", 200, big},
		{"small answer", "/api/red/services", "gzip", 200, `{"ok":true}`},
		{"errors stay plain", "/api/red/services", "gzip", 500, big},
		{"usage stream", "/api/usage/stream", "gzip", 200, big},
	}
	for _, c := range cases {
		req := httptest.NewRequest(http.MethodGet, c.path, nil)
		if c.enc != "" {
			req.Header.Set("Accept-Encoding", c.enc)
		}
		rec := httptest.NewRecorder()
		compressJSON(jsonHandler(c.body, c.status)).ServeHTTP(rec, req)
		if rec.Header().Get("Content-Encoding") != "" || rec.Body.String() != c.body || rec.Code != c.status {
			t.Errorf("%s: encoding %q, code %d", c.name, rec.Header().Get("Content-Encoding"), rec.Code)
		}
	}
}
