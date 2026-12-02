package store

// Accounts made by an edition rather than by the first run or an
// invitation (extension.CreateAccount, extension.CreateSignUp,
// extension.Host.PutIngestKey).

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"github.com/nochaosio/nochaos/apps/services/internal/ids"
	"github.com/nochaosio/nochaos/apps/services/internal/tokens"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// NewAccount is an account the edition creates.
type NewAccount struct {
	// Class puts the account in the edition's account class: its id starts
	// with the class prefix (signals.AccountClass); ids.ErrNoClass when the
	// process has no class.
	Class bool
	// Email and Username of the owner; empty: derived from the account id
	// (<id>@account.invalid).
	Email, Username string
	// ReadOnly makes the owner a shared read-only user (users.read_only):
	// no password, short sessions, every session a viewer.
	ReadOnly     bool
	Kind         signals.Kind // personal when empty
	Plan         string
	Status       string   // the account's first status
	Environments []string // production when empty
}

// CreateAccount creates, in tx, the owner (e-mail verified, no usable
// password), the account, the owner's membership and its environments.
func CreateAccount(ctx context.Context, tx pgx.Tx, a NewAccount) (userID, tenant string, err error) {
	tenant = ids.TenantID()
	if a.Class {
		if tenant, err = ids.ClassTenantID(); err != nil {
			return "", "", err
		}
	}
	if a.Username == "" {
		a.Username = tenant
	}
	if a.Email == "" {
		a.Email = tenant + "@account.invalid"
	}
	if a.Kind == "" {
		a.Kind = signals.Personal
	}
	if !signals.ValidKind(a.Kind) {
		return "", "", ErrInvalidKind
	}
	if a.Status == "" {
		a.Status = StatusProvisioning
	}
	if len(a.Environments) == 0 {
		a.Environments = []string{signals.DefaultEnvironment}
	}
	// "!" is not a valid argon2 hash: password login is impossible.
	if err := tx.QueryRow(ctx, `INSERT INTO users (email, username, password_hash, email_verified, read_only) VALUES (lower($1), $2, '!', true, $3) RETURNING id`,
		a.Email, a.Username, a.ReadOnly).Scan(&userID); err != nil {
		return "", "", err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO tenants (id, user_id, kind, plan_id, status, events_enabled) VALUES ($1,$2,$3,$4,$5,true)`,
		tenant, userID, string(a.Kind), a.Plan, a.Status); err != nil {
		return "", "", err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1,$2,'owner')`, tenant, userID); err != nil {
		return "", "", err
	}
	for _, env := range a.Environments {
		if !signals.ValidEnvironment(env) {
			return "", "", ErrEnvInvalid
		}
		if _, err := tx.Exec(ctx, `INSERT INTO environments (tenant_id, name) VALUES ($1,$2)`, tenant, env); err != nil {
			return "", "", err
		}
	}
	return userID, tenant, nil
}

// ErrBadKey: not an ingestion key of this platform.
var ErrBadKey = errors.New("not an ingestion key")

// PutIngestKey makes plain an active ingestion key of tenant in env (the
// environment created when missing) and returns its hash. Idempotent: an
// existing key is un-revoked.
func (s *Store) PutIngestKey(ctx context.Context, tenant, env, plain string) (string, error) {
	if _, ok := tokens.FromAuthorization("Bearer " + plain); !ok {
		return "", ErrBadKey
	}
	if !signals.ValidEnvironment(env) {
		return "", ErrEnvInvalid
	}
	hash := tokens.Hash(plain)
	err := pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `INSERT INTO environments (tenant_id, name) VALUES ($1,$2) ON CONFLICT DO NOTHING`, tenant, env); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `INSERT INTO ingest_tokens (tenant_id, hash, display, environment) VALUES ($1,$2,$3,$4)
			ON CONFLICT (hash) DO UPDATE SET revoked_at=NULL`, tenant, hash, plain[:len(tokens.Prefix)+6], env)
		return err
	})
	return hash, err
}
