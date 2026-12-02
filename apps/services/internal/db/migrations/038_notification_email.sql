-- E-mail notification channels (docs/notifications.md): the address is
-- sealed in url_enc like a webhook URL, and sent through the platform's SMTP
-- relay by the alerter.
ALTER TABLE notification_channels DROP CONSTRAINT notification_channels_kind_check;
ALTER TABLE notification_channels ADD CONSTRAINT notification_channels_kind_check CHECK (kind IN ('slack', 'discord', 'webhook', 'email'));
