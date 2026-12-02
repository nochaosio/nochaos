package authz

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// fakeAdmission is an edition.Admission with one allowance per signal,
// counting what it was asked. The cloud's plan admission lives in
// another edition; these tests pin the contract authz keeps with it.
type fakeAdmission struct {
	mu       sync.Mutex
	limit    int64
	used     map[signals.Signal]int64
	calls    atomic.Int64
	forgot   []string
	closed   atomic.Bool
	inactive atomic.Bool
}

func newFakeAdmission(limit int64) *fakeAdmission {
	return &fakeAdmission{limit: limit, used: map[signals.Signal]int64{}}
}

func (f *fakeAdmission) Admit(_ context.Context, _ string, sig signals.Signal, n int64) (bool, error) {
	f.calls.Add(1)
	if f.inactive.Load() {
		return false, edition.ErrInactive
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.used[sig]+n > f.limit {
		return false, nil
	}
	f.used[sig] += n
	return true, nil
}

func (f *fakeAdmission) Forget(org string) {
	f.mu.Lock()
	f.forgot = append(f.forgot, org)
	f.mu.Unlock()
}

func (f *fakeAdmission) Run(ctx context.Context)   { <-ctx.Done() }
func (f *fakeAdmission) Close(ctx context.Context) { f.closed.Store(true) }

// admittedLimits turns admission on for every organization, as a plan does.
type admittedLimits struct{}

func (admittedLimits) Quota(context.Context, edition.Account) (edition.Quota, error) {
	return edition.Quota{Admission: true, RateLimitRPS: 1 << 20}, nil
}

// End to end through ServeHTTP: authz asks the Admission with the metered
// payload, answers 429 when it refuses and 403 when it reports the account
// inactive, and hands it back on close.
func TestServerAsksAdmission(t *testing.T) {
	f := setup(t)
	adm := newFakeAdmission(50 * int64(len(`{"name":"checkout"}`)))
	f.srv = New(Config{Limits: admittedLimits{}, PathPrefix: "/check", Admission: adm}, f.rdb, metrics.New())
	f.srv.now = func() time.Time { return f.clock }
	body := `{"name":"checkout"}`
	call := func() (int, string) {
		req := httptest.NewRequest(http.MethodPost, "/check/v1/events", strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+f.token)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		f.srv.ServeHTTP(rec, req)
		return rec.Code, rec.Body.String()
	}
	for i := 0; i < 50; i++ {
		if code, msg := call(); code != http.StatusOK {
			t.Fatal(i, code, msg)
		}
	}
	if adm.used[signals.Events] != 50*int64(len(body)) || adm.calls.Load() != 50 {
		t.Fatalf("admission metered %d bytes in %d calls", adm.used[signals.Events], adm.calls.Load())
	}
	if code, msg := call(); code != http.StatusTooManyRequests || !strings.Contains(msg, "ingestion limit reached for events") {
		t.Fatalf("over the allowance: %d %s", code, msg)
	}
	adm.inactive.Store(true)
	if code, _ := call(); code != http.StatusForbidden {
		t.Fatal("an inactive account:", code)
	}
	f.srv.CloseAdmission(context.Background())
	if !adm.closed.Load() {
		t.Fatal("close hands back the allowance")
	}
}
