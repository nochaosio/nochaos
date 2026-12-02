-- Deployment tracking (trace-analytics, io.nochaos.oop.stream.deploy): a new
-- service.version of a service is a deployment; its operations are compared
-- with the previous version and judged at 5, 15 and 30 minutes. Flink writes
-- absolute values with upserts. Retention: 90 days (internal/api/retention.go).
CREATE TABLE deployments (
    tenant_id        text NOT NULL,
    id               text NOT NULL,             -- Keys.id(tenant, environment, service, version)
    environment      text NOT NULL,
    service          text NOT NULL,
    version          text NOT NULL,
    previous_version text NOT NULL DEFAULT '',
    started_at       timestamptz NOT NULL,
    last_seen        timestamptz NOT NULL,
    status           text NOT NULL CHECK (status IN ('in_progress', 'completed', 'rolled_back')),
    verdict          text NOT NULL CHECK (verdict IN ('pending', 'regression', 'improvement', 'neutral', 'inconclusive')),
    verdict_at       timestamptz,
    comparison       text NOT NULL CHECK (comparison IN ('concurrent', 'baseline', 'none')),
    new_share        double precision NOT NULL DEFAULT 0,
    summary          jsonb NOT NULL DEFAULT '{}',
    PRIMARY KEY (tenant_id, id)
);
CREATE INDEX deployments_recent ON deployments (tenant_id, started_at DESC);
CREATE INDEX deployments_started ON deployments (started_at);

CREATE TABLE deployment_operations (
    tenant_id     text NOT NULL,
    deployment_id text NOT NULL,
    operation     text NOT NULL,
    baseline      jsonb NOT NULL DEFAULT '{}',  -- {count, errors, error_rate, p50_ms, p95_ms, hist}
    concurrent    jsonb NOT NULL DEFAULT '{}',
    candidate     jsonb NOT NULL DEFAULT '{}',
    verdict       text NOT NULL,
    reasons       text[] NOT NULL DEFAULT '{}',
    updated_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, deployment_id, operation)
);
CREATE INDEX deployment_operations_updated ON deployment_operations (updated_at);
