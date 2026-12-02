-- Frontend (RUM) alerts: the kind check of 006 predates alerts.KindRUM, so a
-- Frontend rule failed at the database with a 500.
ALTER TABLE alert_rules DROP CONSTRAINT IF EXISTS alert_rules_kind_check;
ALTER TABLE alert_rules ADD CONSTRAINT alert_rules_kind_check CHECK (kind IN ('apm', 'metrics', 'logs', 'events', 'rum'));
