//go:build integration

package db

import (
	"context"
	"os"
	"testing"
	"time"
)

func TestLockAndClaimAcrossSessions(t *testing.T) {
	ctx := context.Background()
	pool, err := Connect(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if err := Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	// The lock is exclusive per name, and other names are free.
	name := "it-lock-" + time.Now().Format("150405.000000")
	release, ok, err := TryLock(ctx, pool, name)
	if err != nil || !ok {
		t.Fatalf("lock: %v %v", ok, err)
	}
	if _, ok2, _ := TryLock(ctx, pool, name); ok2 {
		t.Fatal("second lock must fail while held")
	}
	other, ok3, _ := TryLock(ctx, pool, name+"-other")
	if !ok3 {
		t.Fatal("another name must be free")
	}
	other()
	release()
	again, ok4, _ := TryLock(ctx, pool, name)
	if !ok4 {
		t.Fatal("lock must be free after release")
	}
	again()

	// A claim wins once per interval, whoever asks.
	if ok, err := Claim(ctx, pool, name, time.Hour); err != nil || !ok {
		t.Fatalf("first claim: %v %v", ok, err)
	}
	if ok, _ := Claim(ctx, pool, name, time.Hour); ok {
		t.Fatal("second claim within the interval must lose")
	}
	if _, err := pool.Exec(ctx, `UPDATE job_runs SET started_at = now() - interval '2 hours' WHERE name=$1`, name); err != nil {
		t.Fatal(err)
	}
	if ok, _ := Claim(ctx, pool, name, time.Hour); !ok {
		t.Fatal("claim after the interval must win")
	}

	// The pool sets a statement_timeout on every connection.
	var timeout string
	if err := pool.QueryRow(ctx, `SHOW statement_timeout`).Scan(&timeout); err != nil || timeout != "15s" {
		t.Fatalf("statement_timeout = %q %v", timeout, err)
	}
}
