-- Muting an alert rule (docs/alerts in the portal: "Mute"): during a deploy
-- or maintenance the rule keeps evaluating and recording its history, but no
-- notification leaves while muted_until is in the future. NULL = not muted.
ALTER TABLE alert_rules ADD COLUMN muted_until timestamptz;
