-- A network error used to be stored with the webhook URL it was sent to
-- (Go's url.Error text), and last_error is shown to every member: forget
-- the errors that may hold one. The next failed send writes a clean one.
UPDATE notification_channels SET last_error = '' WHERE last_error LIKE '%://%';
