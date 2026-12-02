-- MCP keys get an environment scope and an expiry, every call made with one
-- is audited, and an operator can opt one account into an off-by-default
-- module without a deploy (docs/mcp.md).
--
-- environment NULL reads every environment and expires_at NULL never expires:
-- that is what keys created before this migration keep. New keys from the
-- portal always carry an expiry.
ALTER TABLE mcp_tokens ADD COLUMN environment text, ADD COLUMN expires_at timestamptz;

-- One row per API call made with an MCP key: which key, which MCP tool (as
-- the MCP server names it), the route without its query string, the answer's
-- status, time and size. Never the query or the answer itself.
CREATE TABLE mcp_audit (
    id          bigserial PRIMARY KEY,
    tenant_id   text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    token_id    uuid NOT NULL,
    tool        text NOT NULL DEFAULT '',
    method      text NOT NULL,
    route       text NOT NULL,
    status      int NOT NULL,
    duration_ms int NOT NULL,
    bytes       int NOT NULL,
    at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mcp_audit_tenant_at ON mcp_audit (tenant_id, at DESC);

-- Modules an operator turned on for this account (admin module-optin). The
-- flag rules decide what it means: module.mcp is on when "mcp" is listed.
ALTER TABLE tenants ADD COLUMN module_optin text[] NOT NULL DEFAULT '{}';
