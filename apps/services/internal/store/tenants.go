package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

// Tenant is an account (an organization). What another edition keeps
// about it lives in that edition's own tables.
type Tenant struct {
	ID            string    `json:"id"`
	UserID        string    `json:"-"` // owner
	Kind          string    `json:"kind"`
	OrgName       string    `json:"org_name"`
	PlanID        string    `json:"plan"`
	Status        string    `json:"status"`
	EventsEnabled bool      `json:"events_enabled"`
	CreatedAt     time.Time `json:"created_at"`
}

const tenantCols = `id, user_id, kind, org_name, plan_id, status, events_enabled, created_at`

func scanTenant(row pgx.Row) (Tenant, error) {
	var t Tenant
	err := row.Scan(&t.ID, &t.UserID, &t.Kind, &t.OrgName, &t.PlanID, &t.Status, &t.EventsEnabled, &t.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return t, ErrNotFound
	}
	return t, err
}

func (s *Store) TenantByUser(ctx context.Context, userID string) (Tenant, error) {
	return scanTenant(s.DB.QueryRow(ctx, `SELECT `+tenantCols+` FROM tenants WHERE user_id=$1`, userID))
}

func (s *Store) Tenant(ctx context.Context, id string) (Tenant, error) {
	return scanTenant(s.DB.QueryRow(ctx, `SELECT `+tenantCols+` FROM tenants WHERE id=$1`, id))
}

// Tenants returns the tenants in any of the given statuses.
func (s *Store) Tenants(ctx context.Context, statuses ...string) ([]Tenant, error) {
	rows, err := s.DB.Query(ctx, `SELECT `+tenantCols+` FROM tenants WHERE status = ANY($1) ORDER BY id`, statuses)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Tenant
	for rows.Next() {
		t, err := scanTenant(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// SetStatus changes the status; the edition hears it in the same
// transaction (edition.Accounts.Changed "status:<status>").
func (s *Store) SetStatus(ctx context.Context, tenantID, status string) error {
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `UPDATE tenants SET status=$2, updated_at=now() WHERE id=$1`, tenantID, status)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return ErrNotFound
		}
		return edition.AccountsOf(s.Lifecycle).Changed(ctx, tx, tenantID, "status:"+status)
	})
}

// Activate only promotes provisioning -> active (called once every component
// is healthy); the edition hears it in the same transaction
// (edition.Accounts.Changed "status:active").
func (s *Store) Activate(ctx context.Context, tenantID string) (bool, error) {
	var changed bool
	err := pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `UPDATE tenants SET status='active', updated_at=now() WHERE id=$1 AND status='provisioning'`, tenantID)
		if err != nil {
			return err
		}
		changed = tag.RowsAffected() == 1
		if changed {
			return edition.AccountsOf(s.Lifecycle).Changed(ctx, tx, tenantID, "status:active")
		}
		return nil
	})
	return changed, err
}

func (s *Store) SetEvents(ctx context.Context, tenantID string, enabled bool) error {
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `UPDATE tenants SET events_enabled=$2, updated_at=now() WHERE id=$1`, tenantID, enabled); err != nil {
			return err
		}
		return edition.AccountsOf(s.Lifecycle).Changed(ctx, tx, tenantID, "events")
	})
}

// Account is what the edition's Limits needs to know about the tenant:
// its own limits (Own), not only its plan's.
func (t Tenant) Account() edition.Account {
	return edition.Account{ID: t.ID, Plan: t.PlanID, Kind: t.Kind, EventsEnabled: t.EventsEnabled, Own: true}
}
