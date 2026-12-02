-- Account audit log (docs/audit.md): who did what to the account, when and
-- from where. One row per change, written in the same transaction as the
-- change where the code has one, otherwise right after it succeeds.
--
-- actor_user_id has no foreign key on purpose: the row must outlive a
-- member who leaves, and actor_email keeps the address the actor had then.
-- details never holds secrets, tokens, passwords or channel URLs (the
-- writer redacts them before the insert). Rows live 400 days and go with
-- the account when it is deleted.
CREATE TABLE audit_events (
    id            bigserial PRIMARY KEY,
    tenant_id     text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    at            timestamptz NOT NULL DEFAULT now(),
    actor_user_id uuid,
    actor_email   text NOT NULL DEFAULT '',
    actor_kind    text NOT NULL CHECK (actor_kind IN ('user', 'api_key', 'system', 'support')),
    action        text NOT NULL,
    target_type   text NOT NULL DEFAULT '',
    target_id     text NOT NULL DEFAULT '',
    target_label  text NOT NULL DEFAULT '',
    ip            text NOT NULL DEFAULT '',
    user_agent    text NOT NULL DEFAULT '',
    details       jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_events_tenant_at ON audit_events (tenant_id, at DESC, id DESC);
-- The retention cleanup deletes by age across every account.
CREATE INDEX audit_events_at ON audit_events (at);
