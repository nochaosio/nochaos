package router

import (
	"context"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/state"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

type gateFixture struct {
	mr    *miniredis.Miniredis
	rdb   *redis.Client
	gate  *TenantGate
	clock atomic.Int64 // Unix ms
}

func newGateFixture(t *testing.T) *gateFixture {
	t.Helper()
	mr := miniredis.RunT(t)
	// RESP2 and no client identity: opening a connection sends no command, so
	// CommandCount counts only what the gate asks.
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr(), MaxRetries: -1, Protocol: 2, DisableIdentity: true})
	t.Cleanup(func() { _ = rdb.Close() })
	f := &gateFixture{mr: mr, rdb: rdb, gate: NewTenantGate(rdb)}
	f.clock.Store(1_700_000_000_000)
	f.gate.now = func() time.Time { return time.UnixMilli(f.clock.Load()) }
	return f
}

func (f *gateFixture) accept(t *testing.T, tenant string) bool {
	t.Helper()
	ok, err := f.gate.Accept(context.Background(), tenant)
	if err != nil {
		t.Fatalf("%s: %v", tenant, err)
	}
	return ok
}

func TestTenantGateStates(t *testing.T) {
	f := newGateFixture(t)
	if _, err := f.gate.Accept(context.Background(), "abcdefgh"); err == nil {
		t.Fatal("a tenant without state must fail so the collector retries")
	}
	for status, want := range map[string]bool{"active": true, "grace": true, "suspended": false, "deleted": false, "provisioning": false} {
		f.gate.c.Clear()
		_ = f.mr.Set(keys.TenantStatus("abcdefgh"), status)
		if got := f.accept(t, "abcdefgh"); got != want {
			t.Errorf("%s: %v", status, got)
		}
	}
	f.mr.SetError("down")
	f.gate.c.Clear()
	if _, err := f.gate.Accept(context.Background(), "abcdefgh"); err == nil {
		t.Fatal("redis down and nothing cached: error, never a guess")
	}
	f.mr.SetError("")
}

func TestTenantGateClassDeadline(t *testing.T) {
	f := newGateFixture(t)
	f.gate.class = signals.AccountClass{Prefix: "zz"}
	_ = f.mr.Set(keys.TenantStatus("zz000001"), "active")
	if f.accept(t, "zz000001") {
		t.Fatal("an account of the class without a deadline fails closed")
	}
	_ = f.mr.Set(keys.TenantDeadline("zz000001"), strconv.FormatInt(f.clock.Load()+500, 10))
	if !f.accept(t, "zz000001") {
		t.Fatal("deadline not reached yet")
	}
	f.clock.Add(500)
	if f.accept(t, "zz000001") {
		t.Fatal("the deadline is exact, even from the cache")
	}
	// Outside the class no deadline is asked for.
	_ = f.mr.Set(keys.TenantStatus("abcdefgh"), "active")
	if !f.accept(t, "abcdefgh") {
		t.Fatal("an account outside the class needs no deadline")
	}
}

func TestTenantGateCachesOnlyAcceptance(t *testing.T) {
	f := newGateFixture(t)
	_ = f.mr.Set(keys.TenantStatus("abcdefgh"), "suspended")
	if f.accept(t, "abcdefgh") {
		t.Fatal("suspended")
	}
	_ = f.mr.Set(keys.TenantStatus("abcdefgh"), "active") // no notification
	if !f.accept(t, "abcdefgh") {
		t.Fatal("a refusal is never cached: reactivation is seen at once")
	}
	_ = f.mr.Set(keys.TenantStatus("abcdefgh"), "suspended") // no notification
	if !f.accept(t, "abcdefgh") {
		t.Fatal("within GateTTL the cached acceptance holds")
	}
	f.clock.Add(GateTTL.Milliseconds())
	if f.accept(t, "abcdefgh") {
		t.Fatal("after GateTTL the suspension applies even without pub/sub")
	}
}

func TestTenantGateWatch(t *testing.T) {
	f := newGateFixture(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go f.gate.Watch(ctx)
	st := state.State{R: f.rdb}
	if err := st.SetTenant(ctx, "abcdefgh", "active", "starter"); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for !f.accept(t, "abcdefgh") {
		if time.Now().After(deadline) {
			t.Fatal("active tenant refused")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err := st.SetTenant(ctx, "abcdefgh", "suspended", "starter"); err != nil {
		t.Fatal(err)
	}
	for f.accept(t, "abcdefgh") { // the fake clock never passes GateTTL
		if time.Now().After(deadline) {
			t.Fatal("suspension not applied despite pub/sub")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestTenantGateStampede(t *testing.T) {
	f := newGateFixture(t)
	_ = f.mr.Set(keys.TenantStatus("abcdefgh"), "active")
	f.accept(t, "abcdefgh")
	f.clock.Add(GateTTL.Milliseconds())
	before := f.mr.CommandCount()
	var wg sync.WaitGroup
	for range 100 {
		wg.Go(func() { _, _ = f.gate.Accept(context.Background(), "abcdefgh") })
	}
	wg.Wait()
	if n := f.mr.CommandCount() - before; n > 2 {
		t.Fatalf("%d Redis commands for one expiry", n)
	}
}
