package alerts

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ErrSlugTaken is a user-facing conflict: heartbeat slugs are the ping URL,
// so they are unique per tenant.
var ErrSlugTaken = ValidationError{Msg: "a heartbeat with this slug already exists"}

// HeartbeatStore reads and writes the ping side of heartbeat rules. The rows
// themselves are maintained by Store.Create/Update/Delete with the rule.
type HeartbeatStore struct{ DB *pgxpool.Pool }

// LastPing returns the heartbeat's last ping. ok is false when the heartbeat
// was never pinged (or the row is gone mid-delete).
func (s *HeartbeatStore) LastPing(ctx context.Context, ruleID string) (time.Time, bool, error) {
	var at *time.Time
	err := s.DB.QueryRow(ctx, `SELECT last_ping_at FROM heartbeats WHERE rule_id=$1`, ruleID).Scan(&at)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && at == nil) {
		return time.Time{}, false, nil
	}
	if err != nil {
		return time.Time{}, false, err
	}
	return *at, true, nil
}

// Ping records a ping by the heartbeat's own token (the URL is the
// credential) and returns the owning tenant when the token exists and the
// account still runs (a suspended or expired account's tokens are dead).
func (s *HeartbeatStore) Ping(ctx context.Context, token string) (string, bool, error) {
	var tenant string
	err := s.DB.QueryRow(ctx, `UPDATE heartbeats h SET last_ping_at=now() FROM tenants t
		WHERE h.token=$1 AND t.id=h.tenant_id AND t.status IN ('active','grace') RETURNING h.tenant_id`, token).Scan(&tenant)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return tenant, true, nil
}

// Row is the ping side of one heartbeat rule, for the tenant's own listing.
type Row struct {
	RuleID     string     `json:"rule_id"`
	Slug       string     `json:"slug"`
	Token      string     `json:"token"`
	LastPingAt *time.Time `json:"last_ping_at"`
}

// List returns the tenant's heartbeats, including their ping tokens.
func (s *HeartbeatStore) List(ctx context.Context, tenantID string) ([]Row, error) {
	rows, err := s.DB.Query(ctx, `SELECT rule_id::text, slug, token, last_ping_at FROM heartbeats WHERE tenant_id=$1`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Row
	for rows.Next() {
		var r Row
		if err := rows.Scan(&r.RuleID, &r.Slug, &r.Token, &r.LastPingAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}
