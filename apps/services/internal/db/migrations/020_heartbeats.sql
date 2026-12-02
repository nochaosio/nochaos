-- Heartbeats (Opsgenie-style): a rule of kind "heartbeat" expects a periodic
-- ping on /api/heartbeats/<slug>/ping (Bearer API key). The alerter fires the
-- rule when the silence exceeds its window. The slug is unique per tenant and
-- the row keeps the last ping; deleting the rule deletes the heartbeat.
ALTER TABLE alert_rules DROP CONSTRAINT IF EXISTS alert_rules_kind_check;
ALTER TABLE alert_rules ADD CONSTRAINT alert_rules_kind_check CHECK (kind IN ('apm', 'metrics', 'logs', 'events', 'rum', 'heartbeat'));

CREATE TABLE heartbeats (
    rule_id      uuid PRIMARY KEY REFERENCES alert_rules(id) ON DELETE CASCADE,
    tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    slug         text NOT NULL,
    last_ping_at timestamptz,
    UNIQUE (tenant_id, slug)
);
CREATE INDEX heartbeats_tenant ON heartbeats (tenant_id);
