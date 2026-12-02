-- Schema drift (Flink schema-drift job): the learned attribute schema of every
-- span operation, metric and log scope, and its changes. Attribute VALUES are
-- never stored: only keys, OTLP value types and distinct-value estimates.

-- The current learned schema (the baseline the job judges against). The job
-- rewrites a subject's rows with absolute values and deletes keys that left it.
CREATE TABLE schema_attributes (
    tenant_id            text NOT NULL,
    environment          text NOT NULL,
    service              text NOT NULL,
    signal               text NOT NULL,          -- traces, metrics, logs
    subject              text NOT NULL,          -- span operation, metric name or log scope
    scope                text NOT NULL CHECK (scope IN ('resource', 'attribute')),
    attribute            text NOT NULL,
    value_type           text NOT NULL,          -- string, int, double, bool, array, map, bytes, empty
    cardinality_estimate bigint NOT NULL DEFAULT 0,
    first_seen           timestamptz NOT NULL,
    last_seen            timestamptz NOT NULL,
    PRIMARY KEY (tenant_id, environment, service, signal, subject, scope, attribute)
);
CREATE INDEX schema_attributes_last_seen ON schema_attributes (last_seen);

-- Detected changes. The stream owns every column except acked_by/acked_at,
-- which record the human approval (POST /api/schema/changes/{id}/ack).
CREATE TABLE schema_changes (
    tenant_id   text NOT NULL,
    id          text NOT NULL,
    environment text NOT NULL,
    service     text NOT NULL,
    signal      text NOT NULL,
    subject     text NOT NULL,
    kind        text NOT NULL,
    attribute   text NOT NULL,
    scope       text NOT NULL,
    old_value   text NOT NULL DEFAULT '',          -- a type, a name or a count, never a data value
    new_value   text NOT NULL DEFAULT '',
    detected_at timestamptz NOT NULL,
    acked_by    text,
    acked_at    timestamptz,
    PRIMARY KEY (tenant_id, id)
);
CREATE INDEX schema_changes_recent ON schema_changes (tenant_id, detected_at DESC);
CREATE INDEX schema_changes_detected ON schema_changes (detected_at);
