-- Data export (issue #35, docs/data-export.md): a copy of the organization's
-- logs, metrics, spans and events in its own S3-compatible bucket. One
-- destination per organization. The secret key is sealed with AES-256-GCM
-- (DATA_EXPORT_KEY) and never returned by the API.
CREATE TABLE data_exports (
    tenant_id        text PRIMARY KEY REFERENCES tenants(id),
    enabled          boolean NOT NULL DEFAULT false,
    endpoint         text NOT NULL,
    region           text NOT NULL DEFAULT '',
    bucket           text NOT NULL,
    prefix           text NOT NULL DEFAULT '',
    path_style       boolean NOT NULL DEFAULT false,
    use_tls          boolean NOT NULL DEFAULT true,
    signals          text[] NOT NULL DEFAULT '{logs,metrics,spans,events}',
    access_key_id    text NOT NULL,
    secret_sealed    bytea NOT NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    -- Written by the data-export service after each flush.
    last_success_at  timestamptz,
    last_error       text NOT NULL DEFAULT '',
    last_error_at    timestamptz,
    exported_bytes   bigint NOT NULL DEFAULT 0,
    exported_objects bigint NOT NULL DEFAULT 0
);
