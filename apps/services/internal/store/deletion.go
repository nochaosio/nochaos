package store

// The platform's side of deleting an account: its credentials are revoked
// and its data purged from the platform's own tables. The deletion request
// and when to purge belong to an extension, which calls these through
// extension.RevokeCredentials and extension.Host.PurgeTenantData.

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// RevokeCredentials revokes, in tx, every key that acts for tenant:
// ingestion keys, MCP keys and configuration keys.
func RevokeCredentials(ctx context.Context, tx pgx.Tx, tenant string) error {
	for _, table := range []string{"ingest_tokens", "mcp_tokens", "config_tokens"} {
		if _, err := tx.Exec(ctx, `UPDATE `+pgx.Identifier{table}.Sanitize()+` SET revoked_at=coalesce(revoked_at,now()) WHERE tenant_id=$1`, tenant); err != nil {
			return err
		}
	}
	return nil
}

// tenantTablesPurged hold an account's data in the platform's tables.
var tenantTablesPurged = []string{"rum_sessions", "usage_minute", "usage_day", "insights_day", "insights_services", "error_groups", "error_minutes", "service_graph_edges_minute", "slo_sli_minute", "deployments", "deployment_operations", "failure_patterns", "log_patterns", "log_pattern_minutes", "log_pattern_events", "schema_attributes", "schema_changes", "probe_results", "probes", "probe_modules", "alert_rules", "slos", "privacy_policies", "erasure_requests", "data_exports", "audit_events", "ingest_tokens", "mcp_audit", "mcp_tokens", "config_tokens", "environments", "invitations", "memberships"}

// PurgeTenantData deletes a removed account's data from the platform's
// tables (retryable): every row of its own, its organization name and, when
// no other live workspace uses it, the owner's identity. Members' identities
// stay. Only a suspended or deleted account is purged (ErrTenantInactive
// otherwise). An edition's own tables are its to keep or purge.
func (s *Store) PurgeTenantData(ctx context.Context, tenant string) error {
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		// A large account's first purge may outlast the pool's statement_timeout.
		if _, err := tx.Exec(ctx, `SET LOCAL statement_timeout = '5min'`); err != nil {
			return err
		}
		var status string
		if err := tx.QueryRow(ctx, `SELECT status FROM tenants WHERE id=$1 FOR UPDATE`, tenant).Scan(&status); err != nil {
			return err
		}
		if status != StatusSuspended && status != StatusDeleted {
			return ErrTenantInactive
		}
		for _, table := range tenantTablesPurged {
			if _, err := tx.Exec(ctx, `DELETE FROM `+pgx.Identifier{table}.Sanitize()+` WHERE tenant_id=$1`, tenant); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE tenants SET org_name='' WHERE id=$1`, tenant); err != nil {
			return err
		}
		// Preserve identities used by other workspaces; erase an orphan owner.
		_, err := tx.Exec(ctx, `UPDATE users u SET email='deleted-'||u.id::text||'@invalid.local', username='deleted-'||u.id::text, password_hash='!',verify_token=NULL,reset_token=NULL,reset_expires=NULL
            FROM tenants t WHERE t.id=$1 AND u.id=t.user_id
            AND NOT EXISTS(SELECT 1 FROM memberships m JOIN tenants other ON other.id=m.tenant_id WHERE m.user_id=u.id AND other.status NOT IN ('suspended','deleted'))`, tenant)
		return err
	})
}
