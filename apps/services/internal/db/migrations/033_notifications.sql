-- Alert notifications (docs/notifications.md): where an account wants to hear
-- about its alerts (Slack, Discord) and the transactional outbox the alerter
-- delivers from.
--
-- The webhook URL is the whole credential of a Slack or Discord channel, so it
-- is stored encrypted (AES-GCM, key NOTIFY_KEY, bound to tenant and kind);
-- url_hint is what the portal shows (host and the last characters).
CREATE TABLE notification_channels (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    kind          text NOT NULL CHECK (kind IN ('slack', 'discord')),
    name          text NOT NULL,
    url_enc       bytea NOT NULL,
    url_hint      text NOT NULL,
    -- The least severe alert sent here: info sends everything, critical only critical.
    min_severity  text NOT NULL DEFAULT 'info' CHECK (min_severity IN ('info', 'warning', 'critical')),
    -- '' = every environment.
    environment   text NOT NULL DEFAULT '',
    enabled       boolean NOT NULL DEFAULT true,
    last_sent_at  timestamptz,
    last_error    text NOT NULL DEFAULT '',
    last_error_at timestamptz,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, name)
);
CREATE INDEX notification_channels_tenant ON notification_channels (tenant_id);

-- One row per (transition, channel), written in the same transaction as the
-- alert state change (alerts.Store.Save): a restart loses nothing and sends
-- nothing twice except a message whose send outcome was lost (at least once).
-- payload is the rule as it was at the transition, so a rule edited or deleted
-- afterwards still reads right.
CREATE TABLE notification_outbox (
    id              bigserial PRIMARY KEY,
    tenant_id       text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    channel_id      uuid NOT NULL REFERENCES notification_channels(id) ON DELETE CASCADE,
    rule_id         uuid,
    transition      text NOT NULL CHECK (transition IN ('firing', 'resolved', 'test')),
    payload         jsonb NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    attempts        int NOT NULL DEFAULT 0,
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    sent_at         timestamptz,
    failed_at       timestamptz,
    error           text NOT NULL DEFAULT ''
);
CREATE INDEX notification_outbox_due ON notification_outbox (next_attempt_at) WHERE sent_at IS NULL AND failed_at IS NULL;
CREATE INDEX notification_outbox_channel ON notification_outbox (channel_id, created_at DESC);
