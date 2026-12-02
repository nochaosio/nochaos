-- Native dashboards on a grid (api/dashboards_layout.go): panels keep their
-- place in their own JSON; the dashboard keeps its sections and opening
-- defaults in layout ({"rows": [...], "settings": {...}}). version counts
-- the saves and updated_by is who made the last one.
ALTER TABLE dashboards
    ADD COLUMN layout     jsonb NOT NULL DEFAULT '{}',
    ADD COLUMN version    integer NOT NULL DEFAULT 1,
    ADD COLUMN updated_by text NOT NULL DEFAULT '';
UPDATE dashboards SET updated_by = created_by;

-- Stars are personal: one row per person and dashboard of the account.
CREATE TABLE dashboard_stars (
    tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    username     text NOT NULL,
    dashboard_id text NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
    created_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, username, dashboard_id)
);

-- Version history: every save copies the content it replaces here, with the
-- version it had, who saved it (created_by) and when (created_at). The API
-- keeps the newest 30 per dashboard.
CREATE TABLE dashboard_versions (
    dashboard_id text NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
    tenant_id    text NOT NULL,
    version      integer NOT NULL,
    title        text NOT NULL,
    description  text NOT NULL DEFAULT '',
    tags         text[] NOT NULL DEFAULT '{}',
    panels       jsonb NOT NULL,
    variables    jsonb NOT NULL DEFAULT '[]',
    layout       jsonb NOT NULL DEFAULT '{}',
    created_by   text NOT NULL DEFAULT '',
    created_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (dashboard_id, version)
);
