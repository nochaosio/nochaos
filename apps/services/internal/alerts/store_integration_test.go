//go:build integration

package alerts

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/ids"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/internal/testedition"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// Run with: DATABASE_URL=... go test -tags integration ./internal/alerts/
func TestStoreDueAndSave(t *testing.T) {
	ctx := context.Background()
	pool, err := db.Connect(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		t.Skip("no postgres:", err)
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	st := &store.Store{DB: pool}
	n := "s" + ids.TenantID()
	_, tenant, _, err := st.Signup(ctx, n+"@example.com", n, "x", "", signals.Personal, "")
	if err != nil {
		t.Fatal(err)
	}
	if err := testedition.Start(ctx, pool, tenant.ID); err != nil { // the owner verified the email
		t.Fatal(err)
	}
	as := &Store{DB: pool}
	r := base()
	r.TenantID, r.Enabled = tenant.ID, true
	if err := as.Create(ctx, &r); err != nil {
		t.Fatal(err)
	}
	due := func() bool {
		vs, err := as.Due(ctx)
		if err != nil {
			t.Fatal(err)
		}
		for _, v := range vs {
			if v.ID == r.ID {
				return true
			}
		}
		return false
	}
	if due() {
		t.Fatal("a provisioning tenant has no backends yet: its rules are not due")
	}
	if _, err := st.Activate(ctx, tenant.ID); err != nil {
		t.Fatal(err)
	}
	if !due() {
		t.Fatal("rule of an active tenant must be due")
	}

	now := time.Now().Add(time.Second)
	firing := Status{State: Firing, Since: now, LastEval: now}
	if err := as.Save(ctx, &r, nil, firing); err != nil {
		t.Fatal(err)
	}
	// A slower replica finishing an older evaluation must not overwrite it.
	old := Status{State: OK, Since: now.Add(-time.Minute), LastEval: now.Add(-time.Minute)}
	if err := as.Save(ctx, &r, &firing, old); err != nil {
		t.Fatal(err)
	}
	v, _ := as.Get(ctx, tenant.ID, r.ID)
	if v.Status == nil || v.Status.State != Firing {
		t.Fatalf("stale write won: %+v", v.Status)
	}
	h, _ := as.History(ctx, tenant.ID, r.ID, 10)
	if len(h) != 1 || h[0].From != OK || h[0].To != Firing {
		t.Fatalf("history: %+v", h)
	}
	// Deleted while being evaluated: saving is a no-op, not an error.
	if err := as.Delete(ctx, tenant.ID, r.ID); err != nil {
		t.Fatal(err)
	}
	if err := as.Save(ctx, &r, nil, Status{State: OK, Since: now, LastEval: now.Add(time.Second)}); err != nil {
		t.Fatalf("save after delete: %v", err)
	}
	// Disabled rules and suspended tenants are skipped.
	r2 := base()
	r2.TenantID, r2.Enabled = tenant.ID, false
	if err := as.Create(ctx, &r2); err != nil {
		t.Fatal(err)
	}
	if vs, _ := as.Due(ctx); len(vs) > 0 && func() bool {
		for _, v := range vs {
			if v.ID == r2.ID {
				return true
			}
		}
		return false
	}() {
		t.Fatal("disabled rule must not be due")
	}
	// The advisory lock is exclusive.
	rel, ok, err := as.Lock(ctx)
	if err != nil || !ok {
		t.Fatalf("lock: %v %v", ok, err)
	}
	if _, ok2, _ := as.Lock(ctx); ok2 {
		t.Fatal("second lock must fail while held")
	}
	rel()
	rel3, ok3, _ := as.Lock(ctx)
	if !ok3 {
		t.Fatal("lock must be free after release")
	}
	rel3()
}

func TestHeartbeatLifecycle(t *testing.T) {
	ctx := context.Background()
	pool, err := db.Connect(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		t.Skip("no postgres:", err)
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	st := &store.Store{DB: pool}
	n := "s" + ids.TenantID()
	_, tenant, _, err := st.Signup(ctx, n+"@example.com", n, "x", "", signals.Personal, "")
	if err != nil {
		t.Fatal(err)
	}
	if err := testedition.Start(ctx, pool, tenant.ID); err != nil { // the owner verified the email
		t.Fatal(err)
	}
	as := &Store{DB: pool}
	hb := &HeartbeatStore{DB: pool}

	r := base()
	r.TenantID, r.Kind, r.Enabled = tenant.ID, KindHeartbeat, true
	r.Config = Config{Heartbeat: "nightly-backup"}
	if err := as.Create(ctx, &r); err != nil {
		t.Fatal(err)
	}
	if _, ok, err := hb.LastPing(ctx, r.ID); err != nil || ok {
		t.Fatalf("never pinged: ok=%v err=%v", ok, err)
	}

	// The slug is the URL, unique per tenant.
	dup := base()
	dup.TenantID, dup.Kind, dup.Config = tenant.ID, KindHeartbeat, Config{Heartbeat: "nightly-backup"}
	if err := as.Create(ctx, &dup); err == nil || err.Error() != ErrSlugTaken.Error() {
		t.Fatalf("duplicate slug accepted: %v", err)
	}

	rows, err := hb.List(ctx, tenant.ID)
	if err != nil || len(rows) != 1 || rows[0].RuleID != r.ID {
		t.Fatalf("list: %+v %v", rows, err)
	}
	token := rows[0].Token
	if len(token) < 20 || token[:3] != "hb_" {
		t.Fatalf("no ping token minted: %q", token)
	}
	// A provisioning account has no running stack: its tokens do not ping yet.
	if _, ok, _ := hb.Ping(ctx, token); ok {
		t.Fatal("a non-active account must not accept pings")
	}
	if _, err := st.Activate(ctx, tenant.ID); err != nil {
		t.Fatal(err)
	}
	if who, ok, err := hb.Ping(ctx, token); err != nil || !ok || who != tenant.ID {
		t.Fatalf("ping: who=%q ok=%v err=%v", who, ok, err)
	}
	at, ok, err := hb.LastPing(ctx, r.ID)
	if err != nil || !ok || time.Since(at) > time.Minute {
		t.Fatalf("last ping not recorded: %v %v %v", at, ok, err)
	}
	if _, ok, _ := hb.Ping(ctx, "hb_0000000000000000000000000000000000000000000000000000000000000000"); ok {
		t.Fatal("unknown token must not ping")
	}

	// Renaming the slug keeps the ping history and the token; deleting the
	// rule removes the heartbeat and its token stops working.
	r.Config.Heartbeat = "nightly-backup-2"
	if err := as.Update(ctx, &r); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := hb.LastPing(ctx, r.ID); !ok {
		t.Fatal("rename must keep last ping")
	}
	if rows, _ := hb.List(ctx, tenant.ID); len(rows) != 1 || rows[0].Token != token {
		t.Fatalf("rename must keep the token: %+v", rows)
	}
	if err := as.Delete(ctx, tenant.ID, r.ID); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := hb.Ping(ctx, token); ok {
		t.Fatal("deleting the rule must delete the heartbeat")
	}
}
