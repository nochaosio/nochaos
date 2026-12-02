//go:build integration

package llm

import (
	"context"
	"errors"
	"os"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/ids"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// Run with: DATABASE_URL=... go test -tags integration ./internal/llm/
func TestStore(t *testing.T) {
	ctx := context.Background()
	pool, err := db.Connect(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		t.Skip("no postgres:", err)
	}
	t.Cleanup(pool.Close)
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	st := &store.Store{DB: pool}
	tenant := func() string {
		n := "l" + ids.TenantID()
		_, tn, _, err := st.Signup(ctx, n+"@example.com", n, "x", "", signals.Personal, "")
		if err != nil {
			t.Fatal(err)
		}
		return tn.ID
	}
	a, b := tenant(), tenant()
	s := &Store{DB: pool}

	got, err := s.Settings(ctx, a)
	if err != nil || got != DefaultSettings {
		t.Fatalf("defaults: %+v %v", got, err)
	}
	if _, err := s.SaveSettings(ctx, a, Settings{Attribution: "span_attr:app.team", MonthlyBudget: 500, LoopToolCalls: 4, RunawayCalls: 30}); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Settings(ctx, a); got.MonthlyBudget != 500 || got.Attribution != "span_attr:app.team" {
		t.Fatalf("saved: %+v", got)
	}
	var ve ValidationError
	if _, err := s.SaveSettings(ctx, a, Settings{Attribution: "x"}); !errors.As(err, &ve) {
		t.Fatalf("invalid settings: %v", err)
	}
	if got, _ := s.Settings(ctx, b); got != DefaultSettings {
		t.Fatalf("settings leaked across tenants: %+v", got)
	}

	read := 0.1
	if _, err := s.SavePrice(ctx, a, Price{Model: "Claude-Opus-5-5", Provider: "anthropic", Input: 3, Output: 15, CacheRead: &read}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SavePrice(ctx, a, Price{Model: "claude-opus-5-5", Input: 3.5, Output: 15}); err != nil {
		t.Fatal(err) // upsert, case-insensitive
	}
	cat, err := s.Catalog(ctx, a)
	if err != nil {
		t.Fatal(err)
	}
	if p, ok := cat.Lookup("claude-opus-5-5-20261101"); !ok || p.Input != 3.5 || !p.Custom || p.CacheRead != nil {
		t.Fatalf("custom price: %+v", p)
	}
	if catB, _ := s.Catalog(ctx, b); func() bool { p, _ := catB.Lookup("claude-opus-5-5"); return p.Custom }() {
		t.Fatal("prices leaked across tenants")
	}
	if ok, err := s.DeletePrice(ctx, b, "claude-opus-5-5"); ok || err != nil {
		t.Fatalf("another tenant deleted the price: %v %v", ok, err)
	}
	if ok, err := s.DeletePrice(ctx, a, "claude-opus-5-5"); !ok || err != nil {
		t.Fatalf("delete: %v %v", ok, err)
	}
	if ps, _ := s.Prices(ctx, a); len(ps) != 0 {
		t.Fatalf("left: %+v", ps)
	}
}
