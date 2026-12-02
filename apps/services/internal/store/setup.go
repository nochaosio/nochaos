package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nochaosio/nochaos/apps/services/internal/ids"
	"github.com/nochaosio/nochaos/apps/services/internal/tokens"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// ErrAlreadySetUp: the community installation already has its organization.
var ErrAlreadySetUp = errors.New("this installation already has its organization and admin")

// setupLock serializes first runs (pg_advisory_xact_lock key).
const setupLock = 0x6e6f6368 // "noch"

// Organized reports whether the installation has an organization. In the
// community edition there is exactly one once the first run is done.
func (s *Store) Organized(ctx context.Context) (bool, error) {
	var ok bool
	err := s.DB.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM tenants WHERE status <> 'deleted')`).Scan(&ok)
	return ok, err
}

// SetupOrganization is the community first run: it creates the only
// organization, active at once on the fixed stores, and its first admin
// (the owner, email already trusted: whoever runs the installation typed
// it), the default environment and a first API key. It fails with
// ErrAlreadySetUp when an organization exists, however many callers race.
//
// mustChange marks the admin's password as one to replace at first sign-in
// (the default admin, password admin).
func (s *Store) SetupOrganization(ctx context.Context, email, username, pwHash, orgName string, mustChange bool) (User, Tenant, string, error) {
	var u User
	var t Tenant
	plain, hash, display := tokens.Generate()
	err := pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, setupLock); err != nil {
			return err
		}
		var exists bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM tenants WHERE status <> 'deleted')`).Scan(&exists); err != nil {
			return err
		}
		if exists {
			return ErrAlreadySetUp
		}
		err := tx.QueryRow(ctx, `
			INSERT INTO users (email, username, password_hash, email_verified, must_change_password) VALUES (lower($1), $2, $3, true, $4)
			RETURNING id, email, username, password_hash, email_verified, read_only, must_change_password, created_at`,
			email, username, pwHash, mustChange).Scan(&u.ID, &u.Email, &u.Username, &u.PasswordHash, &u.EmailVerified, &u.ReadOnly, &u.MustChangePassword, &u.CreatedAt)
		if err != nil {
			return err
		}
		// The community edition never reads plan_id: its limits come from
		// edition.NoLimits.
		t = Tenant{ID: ids.TenantID(), UserID: u.ID, Kind: string(signals.Company), OrgName: orgName, PlanID: edition.CatalogOf(s.Catalog).DefaultPlan(signals.Company),
			Status: StatusActive, EventsEnabled: true}
		if err := tx.QueryRow(ctx, `
			INSERT INTO tenants (id, user_id, kind, org_name, plan_id, status, events_enabled) VALUES ($1,$2,$3,$4,$5,$6,true) RETURNING created_at`,
			t.ID, t.UserID, t.Kind, t.OrgName, t.PlanID, t.Status).Scan(&t.CreatedAt); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1,$2,'owner')`, t.ID, u.ID); err != nil {
			return err
		}
		// production, and synthetic for demo and test data (fake data).
		for _, env := range []string{signals.DefaultEnvironment, signals.SyntheticEnvironment} {
			if _, err := tx.Exec(ctx, `INSERT INTO environments (tenant_id, name) VALUES ($1,$2)`, t.ID, env); err != nil {
				return err
			}
		}
		_, err = tx.Exec(ctx, `INSERT INTO ingest_tokens (tenant_id, hash, display, environment) VALUES ($1,$2,$3,$4)`, t.ID, hash, display, signals.DefaultEnvironment)
		return err
	})
	if err != nil {
		var pg *pgconn.PgError
		if errors.As(err, &pg) && pg.Code == "23505" {
			return User{}, Tenant{}, "", ErrDuplicate
		}
		return User{}, Tenant{}, "", err
	}
	return u, t, plain, nil
}
