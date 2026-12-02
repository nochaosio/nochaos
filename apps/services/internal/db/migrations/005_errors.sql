-- Error groups computed by Flink (telemetry-insights) from error spans and
-- their "exception" events (docs/decisions.md D24).
CREATE TABLE error_groups (
    tenant_id      text NOT NULL,
    fingerprint    text NOT NULL,
    environment    text NOT NULL,
    service        text NOT NULL,
    operation      text NOT NULL,
    error_type     text NOT NULL,
    message        text NOT NULL,
    stacktrace     text NOT NULL DEFAULT '',
    first_seen     timestamptz NOT NULL,
    last_seen      timestamptz NOT NULL,
    total          bigint NOT NULL,
    sample_traces  text[] NOT NULL DEFAULT '{}',
    PRIMARY KEY (tenant_id, fingerprint)
);
CREATE INDEX error_groups_recent ON error_groups (tenant_id, last_seen DESC);

CREATE TABLE error_minutes (
    tenant_id   text NOT NULL,
    fingerprint text NOT NULL,
    minute      timestamptz NOT NULL,
    count       bigint NOT NULL,
    PRIMARY KEY (tenant_id, fingerprint, minute)
);
