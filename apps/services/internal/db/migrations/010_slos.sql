-- SLOs (Reliability > SLOs). Flink (trace-analytics, SloIndicators) writes
-- the SLI rollups: per tenant, environment, service, operation ('*' = every
-- operation of the service) and event-time minute, the server and consumer
-- spans counted, the bad ones (status ERROR or HTTP 5xx) and their latency
-- histogram (LatencyHistogram bounds). The API evaluates every SLO
-- definition over these rows, so definitions change without a redeploy.
-- Kept 35 days (the longest SLO window is 30 days), see retention.go.
CREATE TABLE slo_sli_minute (
    tenant_id   text NOT NULL,
    environment text NOT NULL,
    service     text NOT NULL,
    operation   text NOT NULL,
    minute      timestamptz NOT NULL,
    total       bigint NOT NULL,
    errors      bigint NOT NULL,
    hist        bigint[] NOT NULL,
    PRIMARY KEY (tenant_id, environment, service, operation, minute)
);
CREATE INDEX slo_sli_minute_minute ON slo_sli_minute (minute);

-- SLO definitions, edited in the portal. version grows on every update, so
-- a status can always be tied to the definition it was computed with.
CREATE TABLE slos (
    id                   text PRIMARY KEY,
    tenant_id            text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name                 text NOT NULL,
    description          text NOT NULL DEFAULT '',
    environment          text NOT NULL,
    service              text NOT NULL,
    operation            text NOT NULL DEFAULT '*',
    sli                  text NOT NULL CHECK (sli IN ('availability', 'latency')),
    latency_threshold_ms double precision NOT NULL DEFAULT 0,
    objective            double precision NOT NULL CHECK (objective > 0.5 AND objective < 1),
    window_days          int NOT NULL CHECK (window_days IN (7, 14, 28, 30)),
    version              int NOT NULL DEFAULT 1,
    created_by           text NOT NULL DEFAULT '',
    created_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, name)
);
