package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/nochaosio/nochaos/apps/services/internal/audit"
	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/tokens"
)

// MaxMCPTokens bounds the active MCP keys of one account.
const MaxMCPTokens = 10

var (
	ErrMCPTokenLimit = errors.New("limit of 10 active MCP keys reached; revoke one before creating another")
	// ErrUnknownEnvironment: the scope names an environment the account lacks.
	ErrUnknownEnvironment = errors.New("unknown environment")
)

// MCPToken is a read-only key of the MCP server. It acts as UserID, the
// member who created it. Environment, when set, is the only environment the
// key reads; ExpiresAt, when set, is when it stops working.
type MCPToken struct {
	ID          string     `json:"id"`
	Name        string     `json:"name"`
	Display     string     `json:"display"`
	CreatedBy   string     `json:"created_by"` // username
	CreatedAt   time.Time  `json:"created_at"`
	LastUsedAt  *time.Time `json:"last_used_at,omitempty"`
	RevokedAt   *time.Time `json:"revoked_at,omitempty"`
	Environment string     `json:"environment,omitempty"`
	ExpiresAt   *time.Time `json:"expires_at,omitempty"`
	UserID      string     `json:"-"`
	TenantID    string     `json:"-"`
}

// MCPTokenSpec is what a new key is made of. Empty Environment reads every
// environment; zero TTL never expires.
type MCPTokenSpec struct {
	Name        string
	Environment string
	TTL         time.Duration
}

// CreateMCPToken returns the token and its plaintext, shown once.
func (s *Store) CreateMCPToken(ctx context.Context, tenantID, userID string, spec MCPTokenSpec) (MCPToken, string, error) {
	plain, hash, display := tokens.GenerateMCP()
	tok := MCPToken{Name: spec.Name, Display: display, UserID: userID, TenantID: tenantID, Environment: spec.Environment}
	var env, expires any
	if spec.Environment != "" {
		env = spec.Environment
	}
	if spec.TTL > 0 {
		e := time.Now().Add(spec.TTL).UTC()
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
		if spec.Environment != "" {
			var ok bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM environments WHERE tenant_id=$1 AND name=$2)`, tenantID, spec.Environment).Scan(&ok); err != nil {
				return err
			}
			if !ok {
				return ErrUnknownEnvironment
			}
		}
		var n int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM mcp_tokens WHERE tenant_id=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())`, tenantID).Scan(&n); err != nil {
			return err
		}
		if n >= MaxMCPTokens {
			return ErrMCPTokenLimit
		}
		if err := tx.QueryRow(ctx, `
			INSERT INTO mcp_tokens (tenant_id, user_id, name, hash, display, environment, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)
			RETURNING id, created_at, (SELECT username FROM users WHERE id=$2)`,
			tenantID, userID, spec.Name, hash, display, env, expires).Scan(&tok.ID, &tok.CreatedAt, &tok.CreatedBy); err != nil {
			return err
		}
		return audit.InTx(ctx, tx, tok.ID)
	})
	if err != nil {
		return MCPToken{}, "", err
	}
	return tok, plain, nil
}

// MCPTokens lists the account's keys, active first.
func (s *Store) MCPTokens(ctx context.Context, tenantID string) ([]MCPToken, error) {
	rows, err := s.DB.Query(ctx, `
		SELECT k.id, k.name, k.display, u.username, k.created_at, k.last_used_at, k.revoked_at, coalesce(k.environment, ''), k.expires_at
		FROM mcp_tokens k JOIN users u ON u.id = k.user_id
		WHERE k.tenant_id=$1
		ORDER BY k.revoked_at IS NOT NULL OR coalesce(k.expires_at < now(), false), k.created_at DESC LIMIT 50`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MCPToken{}
	for rows.Next() {
		var t MCPToken
		if err := rows.Scan(&t.ID, &t.Name, &t.Display, &t.CreatedBy, &t.CreatedAt, &t.LastUsedAt, &t.RevokedAt, &t.Environment, &t.ExpiresAt); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

func (s *Store) RevokeMCPToken(ctx context.Context, tenantID, id string) error {
	tag, err := s.DB.Exec(ctx, `UPDATE mcp_tokens SET revoked_at=now() WHERE id=$1 AND tenant_id=$2 AND revoked_at IS NULL`, id, tenantID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// MCPTokenByHash resolves an active, unexpired key. It also records the use,
// at most once a minute per key, so the list can show when a key was last used.
func (s *Store) MCPTokenByHash(ctx context.Context, hash string) (MCPToken, error) {
	var t MCPToken
	err := s.DB.QueryRow(ctx, `
		SELECT k.id, k.tenant_id, k.user_id, u.username, k.name, coalesce(k.environment, ''), k.expires_at
		FROM mcp_tokens k JOIN users u ON u.id = k.user_id
		WHERE k.hash=$1 AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > now())`, hash).
		Scan(&t.ID, &t.TenantID, &t.UserID, &t.CreatedBy, &t.Name, &t.Environment, &t.ExpiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return MCPToken{}, ErrNotFound
	}
	if err != nil {
		return MCPToken{}, err
	}
	_, _ = s.DB.Exec(ctx, `UPDATE mcp_tokens SET last_used_at=now() WHERE id=$1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`, t.ID)
	return t, nil
}

// MCPCall is one audited API call made with an MCP key: never the query or
// the answer, only who, which tool and route, and how it went.
type MCPCall struct {
	At         time.Time `json:"at"`
	TokenID    string    `json:"token_id"`
	TokenName  string    `json:"token_name"`
	Tool       string    `json:"tool"`
	Method     string    `json:"method"`
	Route      string    `json:"route"`
	Status     int       `json:"status"`
	DurationMS int       `json:"duration_ms"`
	Bytes      int       `json:"bytes"`
}

// MCPAuditRetention is how long audit rows are kept.
const MCPAuditRetention = 30 * 24 * time.Hour

// RecordMCPCall stores one audit row.
func (s *Store) RecordMCPCall(ctx context.Context, tenantID string, c MCPCall) error {
	_, err := s.DB.Exec(ctx, `INSERT INTO mcp_audit (tenant_id, token_id, tool, method, route, status, duration_ms, bytes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
		tenantID, c.TokenID, c.Tool, c.Method, c.Route, c.Status, c.DurationMS, c.Bytes)
	return err
}

// MCPAudit lists the account's most recent MCP calls, newest first.
func (s *Store) MCPAudit(ctx context.Context, tenantID string, limit int) ([]MCPCall, error) {
	rows, err := s.DB.Query(ctx, `
		SELECT a.at, a.token_id, coalesce(k.name, ''), a.tool, a.method, a.route, a.status, a.duration_ms, a.bytes
		FROM mcp_audit a LEFT JOIN mcp_tokens k ON k.id = a.token_id
		WHERE a.tenant_id=$1 AND a.at > now() - $2::interval ORDER BY a.at DESC, a.id DESC LIMIT $3`,
		tenantID, MCPAuditRetention.String(), limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MCPCall{}
	for rows.Next() {
		var c MCPCall
		if err := rows.Scan(&c.At, &c.TokenID, &c.TokenName, &c.Tool, &c.Method, &c.Route, &c.Status, &c.DurationMS, &c.Bytes); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// PruneMCPAudit deletes audit rows older than the retention, in batches.
func (s *Store) PruneMCPAudit(ctx context.Context) (int64, error) {
	return db.DeleteBefore(ctx, s.DB, "mcp_audit", "at", "", time.Now().Add(-MCPAuditRetention), pruneBatch, pruneMaxBatches)
}

// Batched prunes delete at most pruneBatch*pruneMaxBatches rows per call
// in short transactions; the hourly loops catch up on the rest.
const (
	pruneBatch      = 5000
	pruneMaxBatches = 40
)

// ModuleOptIn returns the modules an operator turned on for the account.
func (s *Store) ModuleOptIn(ctx context.Context, tenantID string) ([]string, error) {
	var out []string
	err := s.DB.QueryRow(ctx, `SELECT module_optin FROM tenants WHERE id=$1`, tenantID).Scan(&out)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return out, err
}

// SetModuleOptIn adds (on) or removes a module from the account's opt-ins.
func (s *Store) SetModuleOptIn(ctx context.Context, tenantID, module string, on bool) ([]string, error) {
	q := `UPDATE tenants SET module_optin = array_remove(module_optin, $2) WHERE id=$1 RETURNING module_optin`
	if on {
		q = `UPDATE tenants SET module_optin = array_append(array_remove(module_optin, $2), $2) WHERE id=$1 RETURNING module_optin`
	}
	var out []string
	err := s.DB.QueryRow(ctx, q, tenantID, module).Scan(&out)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return out, err
}
