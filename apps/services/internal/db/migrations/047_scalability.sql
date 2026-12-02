-- Background jobs run in every replica: job_runs records the last start of
-- each periodic job so it runs once per interval across the cluster
-- (db.Claim). Rows are created by the jobs themselves.
CREATE TABLE job_runs (
    name       text PRIMARY KEY,
    started_at timestamptz NOT NULL
);

-- Purges by tenant on tables whose primary key does not start with tenant_id.
CREATE INDEX IF NOT EXISTS notification_outbox_tenant ON notification_outbox (tenant_id);

-- Error list sparklines and totals read a tenant's minutes by time.
CREATE INDEX IF NOT EXISTS error_minutes_tenant_minute ON error_minutes (tenant_id, minute);

-- Readers of the last minute of one signal for every tenant.
CREATE INDEX IF NOT EXISTS usage_minute_signal_ts ON usage_minute (signal, ts);

-- Retention deletes by time. These tables are appended in time order, so a
-- BRIN index finds the old rows for the cost of a few pages.
CREATE INDEX IF NOT EXISTS error_minutes_minute_brin ON error_minutes USING brin (minute);
CREATE INDEX IF NOT EXISTS usage_minute_ts_brin ON usage_minute USING brin (ts);
CREATE INDEX IF NOT EXISTS alert_history_at_brin ON alert_history USING brin (at);
CREATE INDEX IF NOT EXISTS mcp_audit_at_brin ON mcp_audit USING brin (at);
CREATE INDEX IF NOT EXISTS notification_outbox_done ON notification_outbox (created_at)
    WHERE sent_at IS NOT NULL OR failed_at IS NOT NULL;
