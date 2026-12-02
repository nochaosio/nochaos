package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nochaosio/nochaos/apps/services/internal/audit"
	"github.com/nochaosio/nochaos/apps/services/internal/tokens"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

type Token struct {
	ID          string     `json:"id"`
	Environment string     `json:"environment"`
	Display     string     `json:"display"`
	CreatedAt   time.Time  `json:"created_at"`
	RevokedAt   *time.Time `json:"revoked_at,omitempty"`
	Hash        string     `json:"-"`
}

func (s *Store) Tokens(ctx context.Context, tenantID string) ([]Token, error) {
	rows, err := s.DB.Query(ctx, `
		SELECT id, environment, display, created_at, revoked_at, hash FROM ingest_tokens
		WHERE tenant_id=$1 ORDER BY revoked_at IS NOT NULL, created_at DESC LIMIT 50`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Token
	for rows.Next() {
		var t Token
		if err := rows.Scan(&t.ID, &t.Environment, &t.Display, &t.CreatedAt, &t.RevokedAt, &t.Hash); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// TokenScope is what an ingestion key grants: one tenant and one environment.
type TokenScope struct{ Tenant, Environment string }

// ActiveTokenHashes maps every valid token hash to its scope, to rebuild Redis from scratch.
// Keys of expired and suspended accounts stay: authz then refuses them with
// the account's reason instead of "invalid or revoked token", which sent
// people hunting for a key problem (#101); reactivating the account brings
// them back at once.
func (s *Store) ActiveTokenHashes(ctx context.Context) (map[string]TokenScope, error) {
	rows, err := s.DB.Query(ctx, `SELECT k.hash, k.tenant_id, k.environment FROM ingest_tokens k JOIN tenants t ON t.id=k.tenant_id WHERE k.revoked_at IS NULL AND t.status IN ('provisioning','active','grace','expired','suspended')`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]TokenScope{}
	for rows.Next() {
		var h string
		var sc TokenScope
		if err := rows.Scan(&h, &sc.Tenant, &sc.Environment); err != nil {
			return nil, err
		}
		out[h] = sc
	}
	return out, rows.Err()
}

type Environment struct {
	Name       string    `json:"name"`
	ActiveKeys int       `json:"active_keys"`
	CreatedAt  time.Time `json:"created_at"`
}

func (s *Store) Environments(ctx context.Context, tenantID string) ([]Environment, error) {
	rows, err := s.DB.Query(ctx, `
		SELECT e.name, e.created_at, count(k.id) FILTER (WHERE k.revoked_at IS NULL)
		FROM environments e LEFT JOIN ingest_tokens k ON k.tenant_id = e.tenant_id AND k.environment = e.name
		WHERE e.tenant_id=$1 GROUP BY e.name, e.created_at ORDER BY e.created_at`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Environment{}
	for rows.Next() {
		var e Environment
		if err := rows.Scan(&e.Name, &e.CreatedAt, &e.ActiveKeys); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// CreateEnvironment enforces the plan limit by locking the tenant row.
func (s *Store) CreateEnvironment(ctx context.Context, tenantID, name string) error {
	if !signals.ValidEnvironment(name) {
		return ErrEnvInvalid
	}
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		var planID string
		if err := tx.QueryRow(ctx, `SELECT plan_id FROM tenants WHERE id=$1 FOR UPDATE`, tenantID).Scan(&planID); err != nil {
			return err
		}
		q, err := s.quota(ctx, edition.Account{ID: tenantID, Plan: planID})
		if err != nil {
			return err
		}
		var n int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM environments WHERE tenant_id=$1`, tenantID).Scan(&n); err != nil {
			return err
		}
		if q.Environments > 0 && n >= q.Environments {
			return ErrEnvLimit
		}
		_, err = tx.Exec(ctx, `INSERT INTO environments (tenant_id, name) VALUES ($1,$2)`, tenantID, name)
		var pg *pgconn.PgError
		if errors.As(err, &pg) && pg.Code == "23505" {
			return ErrDuplicate
		}
		return err
	})
}

// DeleteEnvironment refuses while active keys exist; revoked keys keep their history.
func (s *Store) DeleteEnvironment(ctx context.Context, tenantID, name string) error {
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		var total, active int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM environments WHERE tenant_id=$1`, tenantID).Scan(&total); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM ingest_tokens WHERE tenant_id=$1 AND environment=$2 AND revoked_at IS NULL`, tenantID, name).Scan(&active); err != nil {
			return err
		}
		if active > 0 {
			return ErrEnvInUse
		}
		if total <= 1 {
			return ErrEnvLast
		}
		if _, err := tx.Exec(ctx, `DELETE FROM ingest_tokens WHERE tenant_id=$1 AND environment=$2`, tenantID, name); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `DELETE FROM environments WHERE tenant_id=$1 AND name=$2`, tenantID, name)
		if err == nil && tag.RowsAffected() == 0 {
			return ErrEnvUnknown
		}
		return err
	})
}

// CreateToken enforces the active token limit by locking the tenant row.
// Every key is scoped to one environment of the tenant.
func (s *Store) CreateToken(ctx context.Context, tenantID, environment string) (Token, string, error) {
	var tok Token
	plain, hash, display := tokens.Generate()
	err := pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		var status string
		if err := tx.QueryRow(ctx, `SELECT status FROM tenants WHERE id=$1 FOR UPDATE`, tenantID).Scan(&status); err != nil {
			return err
		}
		if status == StatusSuspended || status == StatusDeleted {
			return ErrTenantInactive
		}
		var n int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM ingest_tokens WHERE tenant_id=$1 AND environment=$2 AND revoked_at IS NULL`, tenantID, environment).Scan(&n); err != nil {
			return err
		}
		if n >= tokens.MaxActive {
			return ErrTokenLimit
		}
		var exists bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM environments WHERE tenant_id=$1 AND name=$2)`, tenantID, environment).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			return ErrEnvUnknown
		}
		tok = Token{Display: display, Hash: hash, Environment: environment}
		if err := tx.QueryRow(ctx, `INSERT INTO ingest_tokens (tenant_id, hash, display, environment) VALUES ($1,$2,$3,$4) RETURNING id, created_at`,
			tenantID, hash, display, environment).Scan(&tok.ID, &tok.CreatedAt); err != nil {
			return err
		}
		return audit.InTx(ctx, tx, tok.ID)
	})
	if err != nil {
		return Token{}, "", err
	}
	return tok, plain, nil
}

// RevokeToken returns the revoked hash so Redis can be invalidated.
func (s *Store) RevokeToken(ctx context.Context, tenantID, tokenID string) (string, error) {
	var hash string
	err := s.DB.QueryRow(ctx, `
		UPDATE ingest_tokens SET revoked_at=now() WHERE id=$1 AND tenant_id=$2 AND revoked_at IS NULL RETURNING hash`,
		tokenID, tenantID).Scan(&hash)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	return hash, err
}
