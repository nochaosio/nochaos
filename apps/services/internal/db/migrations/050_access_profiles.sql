-- Access profiles: per-feature permissions an admin gives members on top of
-- their role (docs/access-profiles.md). A profile only takes away: for each
-- module (features.All) none, read or write; a module it does not name keeps
-- what the role allows. Owners and admins never get a profile, so nobody can
-- lock the account's managers out.
CREATE TABLE access_profiles (
    id          text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    tenant_id   text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 300),
    permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, name)
);

ALTER TABLE memberships ADD COLUMN profile_id text REFERENCES access_profiles(id) ON DELETE SET NULL;
CREATE INDEX memberships_profile ON memberships (profile_id) WHERE profile_id IS NOT NULL;

-- metadata.name of the profile in configuration as code (kind AccessProfile).
ALTER TABLE access_profiles ADD COLUMN config_name text;
CREATE UNIQUE INDEX access_profiles_config_name ON access_profiles (tenant_id, config_name) WHERE config_name IS NOT NULL;
