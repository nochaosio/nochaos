-- The default admin of a community first run (user admin, password admin)
-- must choose a new password before anything else (docs/editions.md). The
-- API refuses every other call of such a user's sessions.
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;
