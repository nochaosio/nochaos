-- A shared read-only user: no password, short sessions, every session a
-- viewer (extension.NewAccount.ReadOnly). The community edition creates
-- none; an edition that does fills the column for its own users.
ALTER TABLE users ADD COLUMN IF NOT EXISTS read_only boolean NOT NULL DEFAULT false;
