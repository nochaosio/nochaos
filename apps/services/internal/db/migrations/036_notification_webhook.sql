-- Generic HTTPS webhook channels (docs/notifications.md): any receiver that
-- takes a JSON POST (PagerDuty, Opsgenie, Teams workflows, n8n, the account's
-- own endpoint), next to Slack and Discord.
ALTER TABLE notification_channels DROP CONSTRAINT notification_channels_kind_check;
ALTER TABLE notification_channels ADD CONSTRAINT notification_channels_kind_check CHECK (kind IN ('slack', 'discord', 'webhook'));
