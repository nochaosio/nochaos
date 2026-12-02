-- Personal vs company accounts, members and invitations (docs/decisions.md D27).
-- tenants.user_id stays as the owner; access goes through memberships.
ALTER TABLE tenants ADD COLUMN kind text NOT NULL DEFAULT 'personal' CHECK (kind IN ('personal', 'company'));
ALTER TABLE tenants ADD COLUMN org_name text NOT NULL DEFAULT '';

CREATE TABLE memberships (
    tenant_id  text NOT NULL REFERENCES tenants(id),
    user_id    uuid NOT NULL REFERENCES users(id),
    role       text NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, user_id)
);
CREATE INDEX memberships_user ON memberships (user_id);
-- Exactly one owner per account.
CREATE UNIQUE INDEX memberships_one_owner ON memberships (tenant_id) WHERE role = 'owner';
INSERT INTO memberships (tenant_id, user_id, role, created_at) SELECT id, user_id, 'owner', created_at FROM tenants;

CREATE TABLE invitations (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   text NOT NULL REFERENCES tenants(id),
    email       text NOT NULL,
    role        text NOT NULL CHECK (role IN ('admin', 'member', 'viewer')),
    token_hash  text NOT NULL UNIQUE,
    invited_by  uuid NOT NULL REFERENCES users(id),
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL,
    accepted_at timestamptz,
    revoked_at  timestamptz
);
-- One open invitation per e-mail and account.
CREATE UNIQUE INDEX invitations_open ON invitations (tenant_id, email) WHERE accepted_at IS NULL AND revoked_at IS NULL;
