-- Log patterns computed by Flink (log-patterns job): streaming Drain templates
-- per tenant, environment and service. Templates and examples are masked in
-- the job before they are stored (no raw log line is ever written here).
CREATE TABLE log_patterns (
    tenant_id    text NOT NULL,
    id           text NOT NULL,         -- stable: hash of the template at creation
    environment  text NOT NULL,
    service      text NOT NULL,
    template     text NOT NULL,         -- current text (generalizes over time)
    severity     text NOT NULL,         -- dominant severity bucket
    first_seen   timestamptz NOT NULL,
    last_seen    timestamptz NOT NULL,
    total        bigint NOT NULL,
    bytes        bigint NOT NULL,
    example      text NOT NULL DEFAULT '',  -- masked
    max_lines    integer NOT NULL DEFAULT 1,
    is_new_until timestamptz,
    PRIMARY KEY (tenant_id, id)
);
CREATE INDEX log_patterns_recent ON log_patterns (tenant_id, last_seen DESC);
CREATE INDEX log_patterns_last_seen ON log_patterns (last_seen);

CREATE TABLE log_pattern_minutes (
    tenant_id text NOT NULL,
    id        text NOT NULL,
    minute    timestamptz NOT NULL,
    count     bigint NOT NULL,
    bytes     bigint NOT NULL,
    PRIMARY KEY (tenant_id, id, minute)
);
CREATE INDEX log_pattern_minutes_tenant_minute ON log_pattern_minutes (tenant_id, minute);
CREATE INDEX log_pattern_minutes_minute ON log_pattern_minutes (minute);

CREATE TABLE log_pattern_events (
    tenant_id text NOT NULL,
    id        text NOT NULL,
    kind      text NOT NULL CHECK (kind IN ('new', 'surge')),
    at        timestamptz NOT NULL,
    detail    jsonb NOT NULL DEFAULT '{}',
    PRIMARY KEY (tenant_id, id, kind, at)
);
CREATE INDEX log_pattern_events_tenant_at ON log_pattern_events (tenant_id, at DESC);
CREATE INDEX log_pattern_events_at ON log_pattern_events (at);
