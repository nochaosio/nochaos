-- Failure patterns found by Flink (trace-analytics, FailurePatterns): retry
-- storms, circuit breakers and cascades, one row per episode. Rows are
-- upserted with absolute values; retention 30 days on started_at
-- (internal/api/retention.go).
CREATE TABLE failure_patterns (
    tenant_id      text NOT NULL,
    id             text NOT NULL,
    environment    text NOT NULL,
    kind           text NOT NULL CHECK (kind IN ('retry_storm', 'circuit_breaker', 'cascade')),
    caller         text NOT NULL,
    callee         text NOT NULL,
    operation      text NOT NULL DEFAULT '',
    started_at     timestamptz NOT NULL,
    last_seen      timestamptz NOT NULL,
    ended_at       timestamptz,
    status         text NOT NULL CHECK (status IN ('active', 'resolved')),
    confidence     text NOT NULL CHECK (confidence IN ('confirmed', 'likely', 'suspected')),
    severity       text NOT NULL DEFAULT 'medium',
    summary        text NOT NULL DEFAULT '',
    evidence       jsonb NOT NULL DEFAULT '{}',
    sample_traces  text[] NOT NULL DEFAULT '{}',
    PRIMARY KEY (tenant_id, id)
);
CREATE INDEX failure_patterns_recent ON failure_patterns (tenant_id, started_at DESC);
CREATE INDEX failure_patterns_started ON failure_patterns (started_at);
