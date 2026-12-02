-- Real user monitoring and session replay (docs/rum.md). The rrweb events of
-- a session live gzipped in object storage (one prefix per tenant and UTC
-- day); these tables are the index the rum-collector folds every batch into
-- and the API searches. Customer DOM never lands here, only aggregates.

-- Trigram index for the free-text search over users, urls and attributes
-- (pg_trgm is a trusted extension: the database owner may create it).
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE rum_sessions (
    tenant_id        text NOT NULL,
    id               text NOT NULL,
    environment      text NOT NULL DEFAULT 'production',
    status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed','expired')),
    started_at       timestamptz NOT NULL,
    last_event_at    timestamptz NOT NULL,
    ended_at         timestamptz,
    duration_ms      bigint NOT NULL DEFAULT 0,
    next_seq         int NOT NULL DEFAULT 1,
    chunk_count      int NOT NULL DEFAULT 0,
    event_count      int NOT NULL DEFAULT 0,
    size_bytes       bigint NOT NULL DEFAULT 0,
    has_gaps         boolean NOT NULL DEFAULT false,
    replay           boolean NOT NULL DEFAULT true,
    user_id          text NOT NULL DEFAULT '',
    user_email       text NOT NULL DEFAULT '',
    user_name        text NOT NULL DEFAULT '',
    anonymous        boolean NOT NULL DEFAULT true,
    sdk              text NOT NULL DEFAULT '',
    sdk_version      text NOT NULL DEFAULT '',
    browser          text NOT NULL DEFAULT '',
    browser_version  text NOT NULL DEFAULT '',
    os               text NOT NULL DEFAULT '',
    os_version       text NOT NULL DEFAULT '',
    device_type      text NOT NULL DEFAULT 'unknown',
    user_agent       text NOT NULL DEFAULT '',
    screen_width     int NOT NULL DEFAULT 0,
    screen_height    int NOT NULL DEFAULT 0,
    language         text NOT NULL DEFAULT '',
    timezone         text NOT NULL DEFAULT '',
    country          text NOT NULL DEFAULT '',
    entry_url        text NOT NULL DEFAULT '',
    exit_url         text NOT NULL DEFAULT '',
    urls             text[] NOT NULL DEFAULT '{}',
    error_count      int NOT NULL DEFAULT 0,
    console_errors   int NOT NULL DEFAULT 0,
    network_errors   int NOT NULL DEFAULT 0,
    click_count      int NOT NULL DEFAULT 0,
    rage_click_count int NOT NULL DEFAULT 0,
    dead_click_count int NOT NULL DEFAULT 0,
    navigation_count int NOT NULL DEFAULT 0,
    page_count       int NOT NULL DEFAULT 0,
    inactivity_ms    bigint NOT NULL DEFAULT 0,
    attributes       jsonb NOT NULL DEFAULT '{}'::jsonb,
    markers          jsonb NOT NULL DEFAULT '[]'::jsonb,
    chunks           jsonb NOT NULL DEFAULT '[]'::jsonb,
    lcp_ms           double precision,
    cls              double precision,
    inp_ms           double precision,
    fcp_ms           double precision,
    ttfb_ms          double precision,
    search_text      text NOT NULL DEFAULT '',
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id)
);
-- The list is always "one tenant, a window, newest first": one composite
-- index serves the filter, the sort and the keyset pagination.
CREATE INDEX rum_sessions_list ON rum_sessions (tenant_id, started_at DESC, id DESC);
CREATE INDEX rum_sessions_active ON rum_sessions (last_event_at) WHERE status = 'active';
CREATE INDEX rum_sessions_user ON rum_sessions (tenant_id, user_email) WHERE user_email <> '';
CREATE INDEX rum_sessions_user_id ON rum_sessions (tenant_id, user_id) WHERE user_id <> '';
CREATE INDEX rum_sessions_attrs ON rum_sessions USING gin (attributes jsonb_path_ops);
CREATE INDEX rum_sessions_text ON rum_sessions USING gin (search_text gin_trgm_ops);
-- Storage per tenant (quota and the usage page) without scanning rows.
CREATE INDEX rum_sessions_size ON rum_sessions (tenant_id) INCLUDE (size_bytes);

-- One row per session and url, upserted as the SDK refines its readings
-- (LCP and CLS settle late): every metric keeps its worst value.
CREATE TABLE rum_page_views (
    tenant_id             text NOT NULL,
    session_id            text NOT NULL,
    environment           text NOT NULL DEFAULT 'production',
    url                   text NOT NULL,
    started_at            timestamptz NOT NULL,
    lcp_ms                double precision,
    cls                   double precision,
    inp_ms                double precision,
    fcp_ms                double precision,
    ttfb_ms               double precision,
    dom_content_loaded_ms double precision,
    load_ms               double precision,
    transfer_bytes        bigint NOT NULL DEFAULT 0,
    navigation_type       text NOT NULL DEFAULT '',
    PRIMARY KEY (tenant_id, session_id, url),
    FOREIGN KEY (tenant_id, session_id) REFERENCES rum_sessions (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX rum_page_views_window ON rum_page_views (tenant_id, started_at);

-- Public replay links: a token hash, an expiry and the session it opens.
CREATE TABLE rum_share_links (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   text NOT NULL,
    session_id  text NOT NULL,
    token_hash  text NOT NULL UNIQUE,
    created_by  uuid NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL,
    revoked_at  timestamptz,
    FOREIGN KEY (tenant_id, session_id) REFERENCES rum_sessions (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX rum_share_links_session ON rum_share_links (tenant_id, session_id);
