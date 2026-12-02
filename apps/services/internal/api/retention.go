package api

import (
	"context"
	"errors"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/db"
)

// Rows the Flink stream analytics jobs write are bounded in time: this loop
// deletes what is older than each table's retention, in small batches so it
// never holds long locks. Tables and columns are constants (never input).
type retentionRule struct {
	table  string        // table name
	column string        // timestamptz column compared with now() - keep
	keep   time.Duration // how long rows stay
}

// streamRetention lists every stream analytics table with its time column.
var streamRetention = []retentionRule{
	// One entry per table, added by each stream module.
	{"service_graph_edges_minute", "minute", 15 * 24 * time.Hour},
	{"slo_sli_minute", "minute", 35 * 24 * time.Hour},
	{"deployments", "started_at", 90 * 24 * time.Hour},
	{"deployment_operations", "updated_at", 90 * 24 * time.Hour},
	{"log_pattern_minutes", "minute", 15 * 24 * time.Hour},
	{"log_pattern_events", "at", 30 * 24 * time.Hour},
	{"log_patterns", "last_seen", 30 * 24 * time.Hour},
	{"schema_changes", "detected_at", 90 * 24 * time.Hour},
	{"schema_attributes", "last_seen", 30 * 24 * time.Hour},
	{"failure_patterns", "started_at", 30 * 24 * time.Hour},
	// Error minutes feed the error list ranges (at most 30 days); a group's all-time total stays in error_groups.total.
	{"error_minutes", "minute", 35 * 24 * time.Hour},
	// Usage per minute is read for the last minutes; the usage page reads
	// usage_day, which is kept.
	{"usage_minute", "ts", 35 * 24 * time.Hour},
}

const retentionBatch = 5000

// pruneStreamTables runs one retention pass; called every few minutes. A
// failing table does not stop the others.
func (s *Server) pruneStreamTables(ctx context.Context) error {
	var errs []error
	for _, r := range streamRetention {
		// At most 100k rows per table and pass.
		if _, err := db.DeleteBefore(ctx, s.store.DB, r.table, r.column, "", time.Now().Add(-r.keep), retentionBatch, 20); err != nil {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}
