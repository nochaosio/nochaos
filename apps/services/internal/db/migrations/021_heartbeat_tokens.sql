-- Each heartbeat gets its own ping token: the URL is the credential, so a
-- cron needs no API key. It is a ping-only capability (it cannot read or
-- write anything else), so it is stored as the URL shows it.
ALTER TABLE heartbeats ADD COLUMN token text NOT NULL UNIQUE
    DEFAULT ('hb_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));
