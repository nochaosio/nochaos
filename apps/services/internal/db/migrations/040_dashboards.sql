-- Native dashboards (portal Dashboards section): panels are queries over the
-- account's metrics (PromQL), logs and business events (the simple query
-- language of internal/oql), stored as JSON and validated by the API.
-- created_by names the author: a user, or a job that keeps its boards in sync.
CREATE TABLE dashboards (
    id          text PRIMARY KEY,
    tenant_id   text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    title       text NOT NULL,
    description text NOT NULL DEFAULT '',
    tags        text[] NOT NULL DEFAULT '{}',
    panels      jsonb NOT NULL DEFAULT '[]',
    created_by  text NOT NULL DEFAULT '',
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, title)
);
