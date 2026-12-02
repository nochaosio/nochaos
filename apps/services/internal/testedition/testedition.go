// Package testedition is what the platform's tests use for another
// edition's extension points (docs/editions.md): a sign-up starts when its
// e-mail is verified, and a few fixed limits stand in for the edition's.
// It is test support only; no binary imports it.
package testedition

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// Accounts starts a pending sign-up when the owner verifies the e-mail
// (status provisioning) and keeps nothing else.
type Accounts struct{}

var _ edition.Accounts = Accounts{}

// Changed implements edition.Accounts.
func (Accounts) Changed(context.Context, pgx.Tx, string, string) error { return nil }

// Verified implements edition.Accounts.
func (Accounts) Verified(ctx context.Context, tx pgx.Tx, user string) (string, error) {
	return start(ctx, tx, `user_id=$1`, user)
}

// Execer is a pool or a transaction.
type Execer interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// Start starts the pending account tenant as a verification would.
func Start(ctx context.Context, db Execer, tenant string) error {
	_, err := start(ctx, db, `id=$1`, tenant)
	return err
}

func start(ctx context.Context, db Execer, where, arg string) (string, error) {
	var id string
	err := db.QueryRow(ctx, `UPDATE tenants SET status='provisioning', updated_at=now()
		WHERE `+where+` AND status='pending' RETURNING id`, arg).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return id, err
}

// Limits is a fixed commercial quota: what the platform's own limit checks
// (members, environments, alert rules, probes, retention) are tested
// against. Q is every account's, unless ByPlan has its plan.
type Limits struct {
	Q      edition.Quota
	ByPlan map[string]edition.Quota
}

// Quota implements edition.Limits.
func (l Limits) Quota(_ context.Context, a edition.Account) (edition.Quota, error) {
	if q, ok := l.ByPlan[a.Plan]; ok {
		return q, nil
	}
	return l.Q, nil
}

// Catalog has two plan ids, starter (the default) and pro.
type Catalog struct{}

var _ edition.Catalog = Catalog{}

// DefaultPlan implements edition.Catalog.
func (Catalog) DefaultPlan(signals.Kind) string { return "starter" }
