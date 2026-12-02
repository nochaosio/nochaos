package alerts

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
)

// Broken PromQL and LogsQL used to be saved and sit in Error (QA 2026-11):
// the backend's parse error now refuses the save, an unreachable backend
// does not.
func TestCheckQuery(t *testing.T) {
	var seen []string
	be := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query().Get("query")
		seen = append(seen, r.URL.Path+" "+q)
		switch {
		case strings.Contains(q, "down"):
			w.WriteHeader(http.StatusServiceUnavailable)
		case r.URL.Path == "/api/v1/query" && strings.Count(q, "(") != strings.Count(q, ")"):
			w.WriteHeader(http.StatusUnprocessableEntity)
			_, _ = io.WriteString(w, `{"status":"error","errorType":"422","error":"cannot parse \"sum(rate(x[5m]\": unexpected end of stream"}`)
		case r.URL.Path == "/select/logsql/stats_query" && strings.Contains(q, "AND ()"):
			w.WriteHeader(http.StatusBadRequest)
			_, _ = io.WriteString(w, "cannot parse query [foo AND (]: missing ')'\n")
		default:
			_, _ = io.WriteString(w, `{"status":"success","data":{"resultType":"vector","result":[]}}`)
		}
	}))
	defer be.Close()
	ev := &Evaluator{HTTP: be.Client(), URL: func(backends.Component, string) string { return be.URL }}
	rule := func(k Kind, q string) *Rule {
		return &Rule{TenantID: "abcdefgh", Kind: k, Config: Config{Query: q}, WindowS: 3600}
	}
	ctx := context.Background()
	var v ValidationError

	err := ev.CheckQuery(ctx, rule(KindMetrics, "sum(rate(x[5m]"))
	if !errors.As(err, &v) || !strings.Contains(err.Error(), "unexpected end of stream") {
		t.Fatalf("broken PromQL: %v", err)
	}
	// LogsQuery wraps the filter in parentheses; the fake sees "(foo AND ()".
	err = ev.CheckQuery(ctx, rule(KindLogs, "foo AND ("))
	if !errors.As(err, &v) || !strings.Contains(err.Error(), "missing ')'") {
		t.Fatalf("broken LogsQL: %v", err)
	}
	if err := ev.CheckQuery(ctx, rule(KindMetrics, `sum(rate(http_requests_total[5m]))`)); err != nil {
		t.Fatalf("valid query refused: %v", err)
	}
	if err := ev.CheckQuery(ctx, rule(KindLogs, `error`)); err != nil {
		t.Fatalf("valid filter refused: %v", err)
	}
	if err := ev.CheckQuery(ctx, rule(KindMetrics, `down`)); err != nil {
		t.Fatalf("a 5xx must not block the save: %v", err)
	}
	if err := ev.CheckQuery(ctx, rule(KindEvents, "")); err != nil {
		t.Fatalf("events rules have no query language: %v", err)
	}
	for _, s := range seen {
		if strings.HasPrefix(s, "/select/logsql/") && !strings.HasPrefix(strings.SplitN(s, " ", 2)[1], "_time:1s ") {
			t.Errorf("the logs check must stay cheap (one second): %s", s)
		}
	}

	dead := &Evaluator{HTTP: &http.Client{}, URL: func(backends.Component, string) string { return "http://127.0.0.1:1" }}
	if err := dead.CheckQuery(ctx, rule(KindMetrics, "sum(rate(x[5m]")); err != nil {
		t.Fatalf("an unreachable backend must not block the save: %v", err)
	}
}
