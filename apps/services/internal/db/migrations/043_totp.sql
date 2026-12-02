-- Second factor (docs/security.md): TOTP (RFC 6238) and single-use recovery
-- codes. Additive only: a user without a user_mfa row signs in with the
-- password alone, as before.

-- One row per user who started or finished enrolment. The secret is sealed
-- with AES-256-GCM by the API (NOTIFY_KEY, the cipher of notification
-- channel URLs) with the user id as additional data, so a database read
-- never yields a usable secret. enabled_at is NULL while enrolment waits for
-- the first valid code. last_step is the last 30 s time step accepted: a code
-- of that step or an earlier one is refused (no replay).
CREATE TABLE user_mfa (
    user_id       uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    secret_sealed bytea NOT NULL,
    enabled_at    timestamptz,
    last_step     bigint NOT NULL DEFAULT 0,
    created_at    timestamptz NOT NULL DEFAULT now()
);

-- Recovery codes: only the SHA-256 of user id and code (80 random bits) is
-- stored; each one works once.
CREATE TABLE user_recovery_codes (
    user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    hash       text NOT NULL,
    used_at    timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, hash)
);

-- The owner can require a second factor from every member of the account.
ALTER TABLE tenants ADD COLUMN require_mfa boolean NOT NULL DEFAULT false;
