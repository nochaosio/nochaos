package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/nochaosio/nochaos/apps/services/internal/audit"
	"github.com/nochaosio/nochaos/apps/services/internal/tokens"
)

// MaxConfigTokens bounds the active configuration keys of one account.
const MaxConfigTokens = 10

var ErrConfigTokenLimit = errors.New("limit of 10 active configuration keys reached; revoke one before creating another")

// ConfigToken is a configuration-as-code key (docs/config-as-code.md). It
// acts as UserID, the member who created it, on /api/config/* only; Write
// allows apply, otherwise it exports, reads schemas and plans.
type ConfigToken struct {
	ID         string     `json:"id"`
	Name       string     `json:"name"`
	Display    string     `json:"display"`
	Write      bool       `json:"write"`
	CreatedBy  string     `json:"created_by"` // username
	CreatedAt  time.Time  `json:"created_at"`
	ExpiresAt  *time.Time `json:"expires_at,omitempty"`
	LastUsedAt *time.Time `json:"last_used_at,omitempty"`
	RevokedAt  *time.Time `json:"revoked_at,omitempty"`
	UserID     string     `json:"-"`
	TenantID   string     `json:"-"`
}

// CreateConfigToken returns the key and its plaintext, shown once. Zero ttl
// never expires.
func (s *Store) CreateConfigToken(ctx context.Context, tenantID, userID, name string, write bool, ttl time.Duration) (ConfigToken, string, error) {
	plain, hash, display := tokens.GenerateConfig()
	tok := ConfigToken{Name: name, Display: display, Write: write, UserID: userID, TenantID: tenantID}
	var expires any
	if ttl > 0 {
		e := time.Now().Add(ttl).UTC()
		tok.ExpiresAt = &e
		expires = e
	}
	err := pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		var status string
		if err := tx.QueryRow(ctx, `SELECT status FROM tenants WHERE id=$1 FOR UPDATE`, tenantID).Scan(&status); err != nil {
			return err
		}
		if status == StatusSuspended || status == StatusDeleted {
			return ErrTenantInactive
		}
		var n int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM config_tokens WHERE tenant_id=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())`, tenantID).Scan(&n); err != nil {
			return err
		}
		if n >= MaxConfigTokens {
			return ErrConfigTokenLimit
		}
		if err := tx.QueryRow(ctx, `
			INSERT INTO config_tokens (tenant_id, user_id, name, hash, display, can_write, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)
			RETURNING id, created_at, (SELECT username FROM users WHERE id=$2)`,
			tenantID, userID, name, hash, display, write, expires).Scan(&tok.ID, &tok.CreatedAt, &tok.CreatedBy); err != nil {
			return err
		}
		return audit.InTx(ctx, tx, tok.ID)
	})
	if err != nil {
		return ConfigToken{}, "", err
	}
	return tok, plain, nil
}

// ConfigTokens lists the account's keys, active first.
func (s *Store) ConfigTokens(ctx context.Context, tenantID string) ([]ConfigToken, error) {
	rows, err := s.DB.Query(ctx, `
		SELECT k.id, k.name, k.display, k.can_write, u.username, k.created_at, k.expires_at, k.last_used_at, k.revoked_at
		FROM config_tokens k JOIN users u ON u.id = k.user_id
		WHERE k.tenant_id=$1
		ORDER BY k.revoked_at IS NOT NULL OR coalesce(k.expires_at < now(), false), k.created_at DESC LIMIT 50`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ConfigToken{}
	for rows.Next() {
		var t ConfigToken
		if err := rows.Scan(&t.ID, &t.Name, &t.Display, &t.Write, &t.CreatedBy, &t.CreatedAt, &t.ExpiresAt, &t.LastUsedAt, &t.RevokedAt); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// RevokeConfigToken stops a key at once. With userID set, only a key that
// user created (a member revokes their own keys; an admin any of them).
func (s *Store) RevokeConfigToken(ctx context.Context, tenantID, id, userID string) error {
	tag, err := s.DB.Exec(ctx, `UPDATE config_tokens SET revoked_at=now()
		WHERE id=$1 AND tenant_id=$2 AND revoked_at IS NULL AND ($3 = '' OR user_id::text = $3)`, id, tenantID, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// ConfigTokenByHash resolves an active, unexpired key and records its use
// (at most once a minute).
func (s *Store) ConfigTokenByHash(ctx context.Context, hash string) (ConfigToken, error) {
	var t ConfigToken
	err := s.DB.QueryRow(ctx, `
		SELECT k.id, k.tenant_id, k.user_id, u.username, k.name, k.can_write, k.expires_at
		FROM config_tokens k JOIN users u ON u.id = k.user_id
		WHERE k.hash=$1 AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > now())`, hash).
		Scan(&t.ID, &t.TenantID, &t.UserID, &t.CreatedBy, &t.Name, &t.Write, &t.ExpiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return ConfigToken{}, ErrNotFound
	}
	if err != nil {
		return ConfigToken{}, err
	}
	_, _ = s.DB.Exec(ctx, `UPDATE config_tokens SET last_used_at=now() WHERE id=$1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`, t.ID)
	return t, nil
}
