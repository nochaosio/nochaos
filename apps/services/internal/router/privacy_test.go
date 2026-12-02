package router

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/ptrace"

	"github.com/nochaosio/nochaos/apps/services/internal/privacy"
)

func withPolicy(rt *Router, failing string) {
	m, err := privacy.Compile(privacy.Policy{
		Rules:    []privacy.Rule{{Name: "email", Detector: privacy.Email, Action: privacy.Mask, Enabled: true}},
		DropKeys: []string{"http.request.header.authorization"},
	})
	if err != nil {
		panic(err)
	}
	rt.Privacy = func(_ context.Context, tenant string) (*privacy.Masker, error) {
		switch tenant {
		case failing:
			return nil, errors.New("redis down")
		case "aaaaaaaa":
			return m, nil
		}
		return nil, nil
	}
}

func traceBody(email string) []byte {
	td := ptrace.NewTraces()
	sp := td.ResourceSpans().AppendEmpty().ScopeSpans().AppendEmpty().Spans().AppendEmpty()
	sp.Attributes().PutStr("user.email", email)
	sp.Attributes().PutStr("http.request.header.authorization", "Basic abc")
	b, _ := (&ptrace.ProtoMarshaler{}).MarshalTraces(td)
	return b
}

func TestPrivacyMasksOnlyTenantsWithPolicy(t *testing.T) {
	rt, got := setup(t, "")
	withPolicy(rt, "cccccccc")
	if code := post(rt, "/v1/traces", "aaaaaaaa", traceBody("ana@empresa.com")); code != http.StatusOK {
		t.Fatalf("code=%d", code)
	}
	if code := post(rt, "/v1/traces", "bbbbbbbb", traceBody("bob@empresa.com")); code != http.StatusOK {
		t.Fatalf("code=%d", code)
	}
	if len(*got) != 2 {
		t.Fatalf("got %d requests", len(*got))
	}
	for _, r := range *got {
		td, err := (&ptrace.ProtoUnmarshaler{}).UnmarshalTraces(r.body)
		if err != nil {
			t.Fatal(err)
		}
		attrs := td.ResourceSpans().At(0).ScopeSpans().At(0).Spans().At(0).Attributes()
		email, _ := attrs.Get("user.email")
		_, hasAuth := attrs.Get("http.request.header.authorization")
		switch r.tenant {
		case "aaaaaaaa":
			if email.Str() != "[REDACTED:email]" || hasAuth {
				t.Fatalf("tenant with policy not masked: %s auth=%v", email.Str(), hasAuth)
			}
		case "bbbbbbbb":
			// No policy: the body is forwarded byte for byte.
			if !bytes.Equal(r.body, traceBody("bob@empresa.com")) {
				t.Fatal("tenant without policy must not be re-encoded")
			}
		}
	}
}

func TestPrivacyUnknownPolicyAsksForRetry(t *testing.T) {
	rt, got := setup(t, "")
	withPolicy(rt, "cccccccc")
	if code := post(rt, "/v1/traces", "cccccccc", traceBody("ana@empresa.com")); code != http.StatusServiceUnavailable {
		t.Fatalf("policy unavailable must be retried (503), got %d", code)
	}
	if len(*got) != 0 {
		t.Fatal("nothing may be stored while the policy is unknown")
	}
}

func TestPrivacyJSONLogsAndEvents(t *testing.T) {
	rt, got := setup(t, "")
	withPolicy(rt, "")
	ld := plog.NewLogs()
	ld.ResourceLogs().AppendEmpty().ScopeLogs().AppendEmpty().LogRecords().AppendEmpty().Body().SetStr("reset sent to ana@empresa.com")
	body, _ := (&plog.JSONMarshaler{}).MarshalLogs(ld)
	req, _ := http.NewRequest(http.MethodPost, "/v1/logs", bytes.NewReader(body))
	req.Header.Set(HeaderTenant, "aaaaaaaa")
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	rt.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("code=%d", rec.Code)
	}
	out, err := (&plog.ProtoUnmarshaler{}).UnmarshalLogs((*got)[0].body)
	if err != nil {
		t.Fatal("JSON input must be forwarded as protobuf:", err)
	}
	if b := out.ResourceLogs().At(0).ScopeLogs().At(0).LogRecords().At(0).Body().Str(); b != "reset sent to [REDACTED:email]" {
		t.Fatalf("body=%s", b)
	}

	ev := `{"tenant_id":"aaaaaaaa","event_type":"signup","body":{"email":"ana@empresa.com"}}` + "\n" +
		`{"tenant_id":"bbbbbbbb","event_type":"signup","body":{"email":"bob@empresa.com"}}` + "\n"
	if code := post(rt, "/v1/events", "", []byte(ev)); code != http.StatusOK {
		t.Fatalf("events code=%d", code)
	}
	for _, r := range (*got)[1:] {
		s := string(r.body)
		if r.tenant == "aaaaaaaa" && strings.Contains(s, "ana@") {
			t.Fatalf("event not masked: %s", s)
		}
		if r.tenant == "bbbbbbbb" && !strings.Contains(s, "bob@empresa.com") {
			t.Fatalf("other tenant's event changed: %s", s)
		}
	}
}
