-- Environments: logical sub-tenants (dev, qa, production...) inside one
-- tenant stack, separated by deployment.environment.name (docs/decisions.md D21).
CREATE TABLE environments (
    tenant_id  text NOT NULL REFERENCES tenants(id),
    name       text NOT NULL CHECK (name ~ '^[a-z][a-z0-9-]{1,31}$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, name)
);
INSERT INTO environments (tenant_id, name) SELECT id, 'production' FROM tenants ON CONFLICT DO NOTHING;

-- Every ingestion key is scoped to exactly one environment.
ALTER TABLE ingest_tokens ADD COLUMN environment text NOT NULL DEFAULT 'production';
ALTER TABLE ingest_tokens ALTER COLUMN environment DROP DEFAULT;
ALTER TABLE ingest_tokens ADD CONSTRAINT ingest_tokens_env_fk FOREIGN KEY (tenant_id, environment) REFERENCES environments (tenant_id, name);
