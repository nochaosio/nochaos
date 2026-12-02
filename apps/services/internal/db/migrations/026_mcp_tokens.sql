-- Read-only keys of the MCP server (cmd/mcp): an AI client sends one as a
-- Bearer token and the API answers its read calls as the member who created
-- it, with the viewer role. Only the SHA-256 is stored; the plaintext is
-- shown once. Removing the creator from the account stops the key (the
-- membership is checked on every call).
CREATE TABLE mcp_tokens (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name         text NOT NULL,
    hash         text NOT NULL UNIQUE,
    display      text NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    last_used_at timestamptz,
    revoked_at   timestamptz
);
CREATE INDEX mcp_tokens_active ON mcp_tokens (tenant_id) WHERE revoked_at IS NULL;
