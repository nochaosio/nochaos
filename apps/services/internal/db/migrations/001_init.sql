-- Management schema (docs/architecture.md). Customer telemetry never lands here.

CREATE TABLE users (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email           text NOT NULL UNIQUE,
    username        text NOT NULL UNIQUE,
    password_hash   text NOT NULL,
    email_verified  boolean NOT NULL DEFAULT false,
    verify_token    text,
    reset_token     text,
    reset_expires   timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now()
);

-- 1 account = 1 user = 1 tenant (docs/architecture.md#principles).
CREATE TABLE tenants (
    id              text PRIMARY KEY,
    user_id         uuid NOT NULL UNIQUE REFERENCES users(id),
    -- What the edition's Limits read (edition.Catalog.DefaultPlan).
    plan_id         text NOT NULL,
    status          text NOT NULL CHECK (status IN ('pending','provisioning','active','suspended','deleted')),
    events_enabled  boolean NOT NULL DEFAULT false,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ingest_tokens (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   text NOT NULL REFERENCES tenants(id),
    hash        text NOT NULL UNIQUE,
    display     text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    revoked_at  timestamptz
);
CREATE INDEX ingest_tokens_active ON ingest_tokens (tenant_id) WHERE revoked_at IS NULL;

-- Written by Flink (usage-aggregator).
CREATE TABLE usage_minute (
    tenant_id  text NOT NULL,
    signal     text NOT NULL,
    ts         timestamptz NOT NULL,
    bytes      bigint NOT NULL,
    items      bigint NOT NULL,
    PRIMARY KEY (tenant_id, signal, ts)
);

CREATE TABLE usage_day (
    tenant_id  text NOT NULL,
    signal     text NOT NULL,
    day        date NOT NULL,
    bytes      bigint NOT NULL,
    items      bigint NOT NULL,
    PRIMARY KEY (tenant_id, signal, day)
);

-- Written by Flink (telemetry-insights): one value per metric and day.
CREATE TABLE insights_day (
    tenant_id  text NOT NULL,
    day        date NOT NULL,
    metric     text NOT NULL,
    value      double precision NOT NULL,
    PRIMARY KEY (tenant_id, day, metric)
);

CREATE TABLE insights_services (
    tenant_id     text NOT NULL,
    service_name  text NOT NULL,
    environment   text NOT NULL DEFAULT '',
    first_seen    timestamptz NOT NULL,
    last_seen     timestamptz NOT NULL,
    PRIMARY KEY (tenant_id, service_name, environment)
);
