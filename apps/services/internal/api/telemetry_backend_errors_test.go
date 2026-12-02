package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestBackendErrorsNeverExposeTheInternalURL(t *testing.T) {
	s := &Server{log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	internal := "http://traces.t-abcdefgh.svc.cluster.local:10428/select/jaeger/api/traces/x"
	cases := []struct {
		err      error
		code     int
		contains string
	}{
		{&url.Error{Op: "Get", URL: internal, Err: errors.New("connection refused")}, http.StatusServiceUnavailable, "unavailable"},
		{&url.Error{Op: "Get", URL: internal, Err: context.DeadlineExceeded}, http.StatusUnprocessableEntity, "took too long"},
		{fmt.Errorf("%w: Code: 159. Timeout exceeded", errQueryTimeout), http.StatusUnprocessableEntity, "took too long"},
		{&backendStatusError{Backend: "traces", Code: 500}, http.StatusBadGateway, "answered 500"},
		{fmt.Errorf("%w: traces backend answered 400", errQueryTooBroad), http.StatusUnprocessableEntity, "too many traces in this time range; narrow the time range"},
		{errors.New("Code: 62. Syntax error: failed at position 12"), http.StatusUnprocessableEntity, "Syntax error"},
	}
	for _, c := range cases {
		rec := httptest.NewRecorder()
		s.backendError(rec, "traces", c.err)
		var body map[string]string
		_ = json.Unmarshal(rec.Body.Bytes(), &body)
		if rec.Code != c.code || !strings.Contains(body["error"], c.contains) {
			t.Errorf("%v: got %d %q, want %d containing %q", c.err, rec.Code, body["error"], c.code, c.contains)
		}
		if strings.Contains(rec.Body.String(), "svc.cluster.local") || strings.Contains(rec.Body.String(), "10428") {
			t.Errorf("internal url leaked: %s", rec.Body.String())
		}
	}
}
