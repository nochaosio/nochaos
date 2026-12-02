package authz

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/state"
	"github.com/nochaosio/nochaos/apps/services/internal/tokens"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// testClass is an account class as an edition would declare it.
var testClass = signals.AccountClass{Prefix: "zz", Path: "/zz"}

// fakeClassAdmission records what authz asked and answers a fixed decision.
type fakeClassAdmission struct {
	org    string
	signal signals.Signal
	bytes  int64
	code   int
	reason string
}

func (f *fakeClassAdmission) Admit(_ context.Context, org string, sig signals.Signal, n int64) (int, string) {
	f.org, f.signal, f.bytes = org, sig, n
	return f.code, f.reason
}

// classAccount gives the fixture an active account of the class with a key.
func classAccount(t *testing.T, f *fixture) string {
	t.Helper()
	ctx := context.Background()
	st := state.State{R: f.rdb}
	plain, hash, _ := tokens.Generate()
	if err := st.PutToken(ctx, hash, "zzabcdef", "production"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetTenant(ctx, "zzabcdef", "active", "starter"); err != nil {
		t.Fatal(err)
	}
	_ = f.mr.Set(keys.TenantEvents("zzabcdef"), "1")
	return plain
}

// The edition.ClassAdmission contract: authz asks it for an account of the
// class with the decoded body size, passes its refusal through, and lets
// the request in when it answers 0. The class's path segment is stripped.
func TestClassAdmissionHook(t *testing.T) {
	f := setup(t)
	plain := classAccount(t, f)
	_ = f.mr.Set(keys.TenantDeadline("zzabcdef"), strconv.FormatInt(f.clock.Add(time.Hour).UnixMilli(), 10))
	hook := &fakeClassAdmission{code: http.StatusTooManyRequests, reason: "shared_limit"}
	f.srv = New(Config{PathPrefix: "/check", Class: testClass, ClassAdmission: hook, Messages: map[string]string{"shared_limit": "reached its shared limit"}}, f.rdb, metrics.New())
	f.srv.now = func() time.Time { return f.clock }
	body := `{"name":"signup"}`
	call := func(path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/check"+path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+plain)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		f.srv.ServeHTTP(rec, req)
		return rec
	}
	if rec := call("/zz/v1/events"); rec.Code != http.StatusTooManyRequests || !strings.Contains(rec.Body.String(), "shared limit") {
		t.Fatalf("refused by the hook: %d %s", rec.Code, rec.Body)
	}
	if hook.org != "zzabcdef" || hook.signal != signals.Events || hook.bytes != int64(len(body)) {
		t.Fatalf("hook asked with %+v", hook)
	}
	hook.code, hook.reason = 0, ""
	for _, p := range []string{"/zz/v1/events", "/v1/events"} {
		if rec := call(p); rec.Code != http.StatusOK {
			t.Fatalf("%s admitted by the hook: %d %s", p, rec.Code, rec.Body)
		}
	}
	if rec := call("/zz/v1/rum/events"); rec.Code != http.StatusForbidden {
		t.Fatalf("session recordings are refused for the class: %d", rec.Code)
	}
	if rec := call("/other/v1/events"); rec.Code != http.StatusForbidden {
		t.Fatalf("another path segment is an unknown path: %d", rec.Code)
	}
}

// An account of the class past its deadline is refused from the Redis key
// tenant-router's gate reads, before the body is decoded or the edition is
// asked, even while its status still says active.
func TestClassDeadlineRefusedAtAuthz(t *testing.T) {
	f := setup(t)
	f.srv.cfg.Class = testClass
	plain := classAccount(t, f)
	_ = f.mr.Set(keys.TenantDeadline("zzabcdef"), strconv.FormatInt(f.clock.Add(time.Minute).UnixMilli(), 10))
	// Before the deadline the request goes on to checkClass, which has no
	// ClassAdmission here: 503, not the deadline 403.
	if rec := f.call("/zz/v1/traces", "Bearer "+plain); rec.Code != 503 {
		t.Fatalf("before the deadline: %d %s", rec.Code, rec.Body.String())
	}
	f.clock = f.clock.Add(time.Minute)
	for _, p := range []string{"/zz/v1/traces", "/v1/logs", "/v1/events"} {
		rec := f.call(p, "Bearer "+plain)
		if rec.Code != 403 || !strings.Contains(rec.Body.String(), "deadline passed") {
			t.Errorf("%s after the deadline: %d %q", p, rec.Code, rec.Body.String())
		}
	}
	// A deadline moved by the edition reaches authz once the cache entry is
	// dropped (tenant-changed notification).
	_ = f.mr.Set(keys.TenantDeadline("zzabcdef"), strconv.FormatInt(f.clock.Add(time.Hour).UnixMilli(), 10))
	f.srv.vals.Delete(keys.TenantDeadline("zzabcdef"))
	if rec := f.call("/zz/v1/traces", "Bearer "+plain); rec.Code == 403 {
		t.Fatalf("new deadline ignored: %s", rec.Body.String())
	}
}

// Without an account class nothing is set apart: the community edition.
func TestNoClass(t *testing.T) {
	f := setup(t)
	if rec := f.call("/zz/v1/logs", "Bearer "+f.token); rec.Code != http.StatusForbidden {
		t.Fatalf("a path segment without a class is an unknown path: %d", rec.Code)
	}
}
