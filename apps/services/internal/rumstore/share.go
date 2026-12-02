package rumstore

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// ShareLink is a public, expiring replay link. The token is shown once; only
// its hash is stored, so a database read cannot replay someone's customer.
type ShareLink struct {
	ID        string     `json:"id"`
	SessionID string     `json:"session_id"`
	Token     string     `json:"token,omitempty"`
	CreatedAt time.Time  `json:"created_at"`
	ExpiresAt time.Time  `json:"expires_at"`
	RevokedAt *time.Time `json:"revoked_at,omitempty"`
}

// MaxShareTTL bounds how long a public link lives. An unbounded link is an
// unauthenticated, permanent copy of a customer session.
const MaxShareTTL = 30 * 24 * time.Hour

func newToken() (plain, hash string) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	plain = base64.RawURLEncoding.EncodeToString(b)
	return plain, HashToken(plain)
}

// HashToken is what the database keeps of a share token (hex SHA-256), so a
// leaked table cannot be used to open links.
func HashToken(plain string) string {
	sum := sha256.Sum256([]byte(plain))
	return hex.EncodeToString(sum[:])
}

// CreateShare mints a link for a session of the tenant.
func (s *Store) CreateShare(ctx context.Context, tenant, sessionID, userID string, ttl time.Duration) (*ShareLink, error) {
	if ttl <= 0 || ttl > MaxShareTTL {
		ttl = 7 * 24 * time.Hour
	}
	plain, hash := newToken()
	l := &ShareLink{SessionID: sessionID, Token: plain}
	err := s.DB.QueryRow(ctx, `
		INSERT INTO rum_share_links (tenant_id, session_id, token_hash, created_by, expires_at)
		SELECT $1, $2, $3, $4, now() + $5::interval WHERE EXISTS (SELECT 1 FROM rum_sessions WHERE tenant_id = $1 AND id = $2)
		RETURNING id::text, created_at, expires_at`, tenant, sessionID, hash, userID, ttl).Scan(&l.ID, &l.CreatedAt, &l.ExpiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return l, nil
}

func (s *Store) ListShares(ctx context.Context, tenant, sessionID string) ([]ShareLink, error) {
	rows, err := s.DB.Query(ctx, `SELECT id::text, session_id, created_at, expires_at, revoked_at FROM rum_share_links
		WHERE tenant_id = $1 AND session_id = $2 ORDER BY created_at DESC`, tenant, sessionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ShareLink{}
	for rows.Next() {
		var l ShareLink
		if err := rows.Scan(&l.ID, &l.SessionID, &l.CreatedAt, &l.ExpiresAt, &l.RevokedAt); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

func (s *Store) RevokeShare(ctx context.Context, tenant, linkID string) error {
	tag, err := s.DB.Exec(ctx, `UPDATE rum_share_links SET revoked_at = now() WHERE tenant_id = $1 AND id::text = $2 AND revoked_at IS NULL`, tenant, linkID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// ResolveShare exchanges a public token for the tenant and session it
// grants. Expired, revoked and never-existed are indistinguishable: a public
// endpoint must not confirm which tokens were ever real.
func (s *Store) ResolveShare(ctx context.Context, plain string) (tenant, sessionID string, err error) {
	err = s.DB.QueryRow(ctx, `SELECT tenant_id, session_id FROM rum_share_links
		WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()`, HashToken(plain)).Scan(&tenant, &sessionID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", ErrNotFound
	}
	return tenant, sessionID, err
}
