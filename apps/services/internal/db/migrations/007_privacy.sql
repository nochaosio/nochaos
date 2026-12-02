-- Data controls for LGPD (docs/decisions.md D26).
CREATE TABLE privacy_policies (
    tenant_id  text PRIMARY KEY REFERENCES tenants(id),
    policy     jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Erasure requests are audited without storing the erased value itself.
CREATE TABLE erasure_requests (
    id           bigserial PRIMARY KEY,
    tenant_id    text NOT NULL REFERENCES tenants(id),
    value_hash   text NOT NULL,
    signals      text[] NOT NULL,
    status       text NOT NULL CHECK (status IN ('submitted', 'failed')),
    detail       text NOT NULL DEFAULT '',
    requested_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX erasure_requests_tenant ON erasure_requests (tenant_id, requested_at DESC);
