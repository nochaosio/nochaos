package state

import (
	"context"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
)

// A Reconcile snapshot taken before an activation must not put the old status back.
func TestReconcileNeverOverwritesANewerChange(t *testing.T) {
	mr := miniredis.RunT(t)
	mr.SetTime(time.UnixMilli(1_000_000))
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	s := State{R: rdb}
	ctx := context.Background()
	snapshot := int64(1_000_000) // Reconcile read PostgreSQL here: still provisioning

	mr.SetTime(time.UnixMilli(1_000_500))
	if err := s.SetTenant(ctx, "abcd1234", "active", "starter"); err != nil {
		t.Fatal(err)
	}
	stale := []string{keys.TenantStatus("abcd1234"), keys.TenantPlan("abcd1234"), keys.TenantEvents("abcd1234"), keys.TenantWrittenAt("abcd1234")}
	n, err := reconcileTenant.Run(ctx, rdb, stale, "provisioning", "starter", "1", snapshot, keys.ChanTenantChanged, "abcd1234").Int()
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := mr.Get(keys.TenantStatus("abcd1234")); n != 0 || got != "active" {
		t.Fatalf("stale snapshot wrote %q (n=%d)", got, n)
	}

	// A snapshot taken after the change is the truth and is written.
	n, err = reconcileTenant.Run(ctx, rdb, stale, "grace", "starter", "1", int64(1_000_600), keys.ChanTenantChanged, "abcd1234").Int()
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := mr.Get(keys.TenantStatus("abcd1234")); n != 1 || got != "grace" {
		t.Fatalf("fresh snapshot not written: %q (n=%d)", got, n)
	}
	// A tenant never written by the API is always reconciled.
	other := []string{keys.TenantStatus("abcdefgh"), keys.TenantPlan("abcdefgh"), keys.TenantEvents("abcdefgh"), keys.TenantWrittenAt("abcdefgh")}
	if n, _ := reconcileTenant.Run(ctx, rdb, other, "active", "pro", "0", snapshot, keys.ChanTenantChanged, "abcdefgh").Int(); n != 1 {
		t.Fatal("unknown tenant skipped")
	}
}

// #102: a key revoked while Reconcile is between its PostgreSQL snapshot and
// the write-back must stay revoked.
func TestReconcileDoesNotResurrectARevokedToken(t *testing.T) {
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	s := State{R: rdb}
	ctx := context.Background()
	if err := s.PutToken(ctx, "h1", "t1", "prod"); err != nil {
		t.Fatal(err)
	}
	// Reconcile read "h1" as valid, then the API revoked it.
	if err := s.RevokeToken(ctx, "h1"); err != nil {
		t.Fatal(err)
	}
	n, err := putTokenUnlessRevoked.Run(ctx, rdb, []string{keys.Token("h1"), keys.TokenRevoked("h1")}, "t1", "prod").Int()
	if err != nil {
		t.Fatal(err)
	}
	if n != 0 || mr.Exists(keys.Token("h1")) {
		t.Fatalf("stale snapshot wrote the revoked key back (n=%d)", n)
	}
	if ttl := mr.TTL(keys.TokenRevoked("h1")); ttl <= 0 || ttl > RevokedTombstoneTTL {
		t.Fatalf("tombstone ttl %v", ttl)
	}
	// A key never revoked is written.
	if n, err := putTokenUnlessRevoked.Run(ctx, rdb, []string{keys.Token("h2"), keys.TokenRevoked("h2")}, "t2", "dev").Int(); err != nil || n != 1 {
		t.Fatalf("valid key not written: %d %v", n, err)
	}
	if got := mr.HGet(keys.Token("h2"), "tenant"); got != "t2" {
		t.Fatalf("tenant %q", got)
	}
}

// Reconcile's own clean-up leaves no tombstone: a key removed because its
// tenant left the active set must come back when the tenant does.
func TestReconcileCleanupLeavesNoTombstone(t *testing.T) {
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	s := State{R: rdb}
	ctx := context.Background()
	if err := s.PutToken(ctx, "h3", "t3", "prod"); err != nil {
		t.Fatal(err)
	}
	if err := s.dropToken(ctx, "h3"); err != nil {
		t.Fatal(err)
	}
	if mr.Exists(keys.Token("h3")) || mr.Exists(keys.TokenRevoked("h3")) {
		t.Fatal("dropToken must delete the key without a tombstone")
	}
	if n, err := putTokenUnlessRevoked.Run(ctx, rdb, []string{keys.Token("h3"), keys.TokenRevoked("h3")}, "t3", "prod").Int(); err != nil || n != 1 {
		t.Fatalf("restored tenant's key not written back: %d %v", n, err)
	}
}
