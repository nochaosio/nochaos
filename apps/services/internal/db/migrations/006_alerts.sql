-- In-platform alerting (docs/decisions.md D25): rules, current state and history.
CREATE TABLE alert_rules (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   text NOT NULL REFERENCES tenants(id),
    name        text NOT NULL,
    kind        text NOT NULL CHECK (kind IN ('apm', 'metrics', 'logs', 'events')),
    config      jsonb NOT NULL,
    op          text NOT NULL CHECK (op IN ('>', '>=', '<', '<=')),
    threshold   double precision NOT NULL,
    window_s    int NOT NULL,
    for_s       int NOT NULL DEFAULT 0,
    severity    text NOT NULL CHECK (severity IN ('critical', 'warning', 'info')),
    environment text NOT NULL DEFAULT '',
    enabled     boolean NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alert_rules_tenant ON alert_rules (tenant_id);

CREATE TABLE alert_states (
    rule_id    uuid PRIMARY KEY REFERENCES alert_rules(id) ON DELETE CASCADE,
    state      text NOT NULL CHECK (state IN ('ok', 'pending', 'firing', 'nodata', 'error')),
    value      double precision,
    since      timestamptz NOT NULL,
    last_eval  timestamptz NOT NULL,
    message    text NOT NULL DEFAULT ''
);

CREATE TABLE alert_history (
    id         bigserial PRIMARY KEY,
    rule_id    uuid NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
    tenant_id  text NOT NULL,
    from_state text NOT NULL,
    to_state   text NOT NULL,
    value      double precision,
    at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alert_history_rule ON alert_history (rule_id, at DESC);
CREATE INDEX alert_history_tenant ON alert_history (tenant_id, at DESC);

