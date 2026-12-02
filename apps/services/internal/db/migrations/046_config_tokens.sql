-- Configuration-as-code keys (docs/config-as-code.md): CI sends one as a
-- Bearer token to export, plan and (with the write scope) apply YAML or
-- JSON. A key acts as the member who created it, never above that member's
-- current role, and only on /api/config/*. Only the SHA-256 is stored; the
-- plaintext is shown once.
CREATE TABLE config_tokens (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name         text NOT NULL,
    hash         text NOT NULL UNIQUE,
    display      text NOT NULL,
    can_write    boolean NOT NULL DEFAULT false,
    created_at   timestamptz NOT NULL DEFAULT now(),
    expires_at   timestamptz,
    last_used_at timestamptz,
    revoked_at   timestamptz
);
CREATE INDEX config_tokens_active ON config_tokens (tenant_id) WHERE revoked_at IS NULL;
