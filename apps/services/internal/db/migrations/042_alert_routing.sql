-- Alert routing and reminders (docs/notifications.md, issue #94 items 1, 5, 9).
-- Every change is additive: NULL keeps the behaviour a rule had before.

-- Which states notify. NULL = the default of the rule's kind (firing and
-- nodata for apm, heartbeat and probe rules, firing for the others), so
-- existing rules follow the defaults without being rewritten.
ALTER TABLE alert_rules ADD COLUMN notify_on text[]
    CHECK (notify_on IS NULL OR (cardinality(notify_on) BETWEEN 1 AND 3 AND notify_on <@ ARRAY['firing', 'nodata', 'error']));

-- Reminder while a rule keeps firing ("still_firing"), in seconds. NULL = never.
ALTER TABLE alert_rules ADD COLUMN renotify_every_s int
    CHECK (renotify_every_s IS NULL OR renotify_every_s BETWEEN 900 AND 604800);

-- The channels a rule notifies. NULL or empty = every channel of the
-- account, as before. Each channel's own severity and environment filters
-- still apply on top.
ALTER TABLE alert_rules ADD COLUMN channel_ids uuid[];

-- When the current incident of the rule was last announced (firing, nodata,
-- error or a reminder); NULL once it is back to ok. Drives still_firing and
-- the "resolved" message after a notified nodata or error.
ALTER TABLE alert_states ADD COLUMN last_notified_at timestamptz;

-- SLO burn-rate rules (kind slo).
ALTER TABLE alert_rules DROP CONSTRAINT IF EXISTS alert_rules_kind_check;
ALTER TABLE alert_rules ADD CONSTRAINT alert_rules_kind_check
    CHECK (kind IN ('apm', 'metrics', 'logs', 'events', 'rum', 'heartbeat', 'probe', 'llm', 'slo'));

-- New transitions in the outbox (additive to the webhook body version 1).
ALTER TABLE notification_outbox DROP CONSTRAINT IF EXISTS notification_outbox_transition_check;
ALTER TABLE notification_outbox ADD CONSTRAINT notification_outbox_transition_check
    CHECK (transition IN ('firing', 'resolved', 'test', 'nodata', 'error', 'still_firing'));
