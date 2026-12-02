-- Modules that close gaps against New Relic, Datadog and Dynatrace
-- (docs/gaps.md). Each table belongs to one module flag; the rows stay when
-- the module is turned off and come back when it is turned on again.

-- templates: dashboard variables ($service, $env, ...) used by panel queries.
ALTER TABLE dashboards ADD COLUMN variables jsonb NOT NULL DEFAULT '[]';

-- incidents: one row per incident, its timeline in incident_events.
CREATE TABLE incidents (
    id          text PRIMARY KEY,
    tenant_id   text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    number      integer NOT NULL,
    title       text NOT NULL,
    severity    text NOT NULL DEFAULT 'sev3',      -- sev1 (worst) .. sev4
    status      text NOT NULL DEFAULT 'investigating', -- investigating, identified, monitoring, resolved
    commander   text NOT NULL DEFAULT '',
    summary     text NOT NULL DEFAULT '',
    services    text[] NOT NULL DEFAULT '{}',
    alert_ids   text[] NOT NULL DEFAULT '{}',
    created_by  text NOT NULL DEFAULT '',
    started_at  timestamptz NOT NULL DEFAULT now(),
    resolved_at timestamptz,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, number)
);
CREATE INDEX incidents_tenant_status ON incidents (tenant_id, status, started_at DESC);

CREATE TABLE incident_events (
    id          bigserial PRIMARY KEY,
    incident_id text NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
    at          timestamptz NOT NULL DEFAULT now(),
    author      text NOT NULL DEFAULT '',
    kind        text NOT NULL,                     -- created, note, status, severity, commander, link
    body        text NOT NULL DEFAULT ''
);
CREATE INDEX incident_events_incident ON incident_events (incident_id, at);

-- catalog: what the team knows about a service that telemetry cannot say.
CREATE TABLE service_catalog (
    tenant_id   text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    service     text NOT NULL,
    description text NOT NULL DEFAULT '',
    team        text NOT NULL DEFAULT '',
    owner       text NOT NULL DEFAULT '',
    tier        text NOT NULL DEFAULT '',          -- '', tier1, tier2, tier3
    lifecycle   text NOT NULL DEFAULT '',          -- '', experimental, production, deprecated
    oncall      text NOT NULL DEFAULT '',
    runbook_url text NOT NULL DEFAULT '',
    repo_url    text NOT NULL DEFAULT '',
    chat        text NOT NULL DEFAULT '',
    language    text NOT NULL DEFAULT '',
    tags        text[] NOT NULL DEFAULT '{}',
    updated_by  text NOT NULL DEFAULT '',
    updated_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, service)
);

-- notebooks: markdown and query cells kept as JSON, validated by the API.
CREATE TABLE notebooks (
    id          text PRIMARY KEY,
    tenant_id   text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    title       text NOT NULL,
    cells       jsonb NOT NULL DEFAULT '[]',
    time_range  text NOT NULL DEFAULT '1h',
    created_by  text NOT NULL DEFAULT '',
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notebooks_tenant ON notebooks (tenant_id, updated_at DESC);
