-- Synthetic probes (docs/synthetics.md): the platform checks a target from the
-- outside on a schedule (HTTP, TCP, ICMP, DNS), the way blackbox_exporter
-- does. A probe points at a module: a built-in one (defined in code, by name)
-- or a custom one of the account (probe_modules), which is where methods,
-- headers, proxies, TLS options and expectations live.
CREATE TABLE probe_modules (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name        text NOT NULL,
    description text NOT NULL DEFAULT '',
    prober      text NOT NULL CHECK (prober IN ('http', 'tcp', 'icmp', 'dns')),
    config      jsonb NOT NULL DEFAULT '{}',
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, name)
);

-- One row per target. The last_* columns summarize the newest result so the
-- list needs no scan of probe_results; failures counts the current streak of
-- failed checks and state_since is when the probe last changed between up and
-- down. next_run_at is the schedule the prober claims rows by (SKIP LOCKED).
CREATE TABLE probes (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name          text NOT NULL,
    target        text NOT NULL,
    module        text NOT NULL,
    interval_s    int NOT NULL CHECK (interval_s BETWEEN 10 AND 86400),
    timeout_s     int NOT NULL CHECK (timeout_s BETWEEN 1 AND 60),
    environment   text NOT NULL DEFAULT '',
    labels        jsonb NOT NULL DEFAULT '{}',
    enabled       boolean NOT NULL DEFAULT true,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    next_run_at   timestamptz NOT NULL DEFAULT now(),
    last_run_at   timestamptz,
    last_success  boolean,
    last_duration_ms double precision,
    last_status   int,
    last_error    text NOT NULL DEFAULT '',
    last_cert_expiry timestamptz,
    failures      int NOT NULL DEFAULT 0,
    state_since   timestamptz,
    UNIQUE (tenant_id, name)
);
CREATE INDEX probes_tenant ON probes (tenant_id);
CREATE INDEX probes_due ON probes (next_run_at) WHERE enabled;

-- Every check. info holds the phases (resolve, connect, tls, processing,
-- transfer) and what the prober saw (HTTP version, TLS, ICMP loss, DNS
-- answers). Rows older than the retention are deleted by the prober.
CREATE TABLE probe_results (
    probe_id    uuid NOT NULL REFERENCES probes(id) ON DELETE CASCADE,
    tenant_id   text NOT NULL,
    at          timestamptz NOT NULL,
    success     boolean NOT NULL,
    duration_ms double precision NOT NULL,
    status_code int,
    error       text NOT NULL DEFAULT '',
    cert_expiry timestamptz,
    ip          text NOT NULL DEFAULT '',
    location    text NOT NULL DEFAULT '',
    info        jsonb NOT NULL DEFAULT '{}',
    PRIMARY KEY (probe_id, at)
);
CREATE INDEX probe_results_tenant_at ON probe_results (tenant_id, at);
CREATE INDEX probe_results_at ON probe_results (at);

-- A probe alert fires on a probe's failures, uptime or latency.
ALTER TABLE alert_rules DROP CONSTRAINT IF EXISTS alert_rules_kind_check;
ALTER TABLE alert_rules ADD CONSTRAINT alert_rules_kind_check CHECK (kind IN ('apm', 'metrics', 'logs', 'events', 'rum', 'heartbeat', 'probe'));
