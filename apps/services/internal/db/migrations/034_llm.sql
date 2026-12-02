-- AI observability (docs/llm.md): the account's own model prices and its
-- settings. Usage itself is never stored here: it is read from the spans in
-- the tenant's VictoriaTraces.

-- Prices in US dollars per million tokens. model is a model id or a prefix
-- of one ("claude-sonnet", "my-finetune"); these entries win over the
-- built-in list prices. cache_read/cache_write NULL mean "same as input".
CREATE TABLE llm_prices (
    tenant_id   text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    model       text NOT NULL CHECK (length(model) BETWEEN 1 AND 200),
    provider    text NOT NULL DEFAULT '',
    input       double precision NOT NULL CHECK (input >= 0),
    output      double precision NOT NULL CHECK (output >= 0),
    cache_read  double precision CHECK (cache_read >= 0),
    cache_write double precision CHECK (cache_write >= 0),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, model)
);

CREATE TABLE llm_settings (
    tenant_id       text PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    -- The span or resource attribute costs are charged back to
    -- ("span_attr:app.team"); '' = no chargeback breakdown.
    attribution     text NOT NULL DEFAULT '',
    -- Monthly budget in US dollars; 0 = none.
    monthly_budget  double precision NOT NULL DEFAULT 0 CHECK (monthly_budget >= 0),
    -- A tool called this many times in one trace is a loop.
    loop_tool_calls int NOT NULL DEFAULT 5 CHECK (loop_tool_calls BETWEEN 2 AND 1000),
    -- A trace with this many model calls is a runaway run.
    runaway_calls   int NOT NULL DEFAULT 25 CHECK (runaway_calls BETWEEN 2 AND 10000),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE alert_rules DROP CONSTRAINT IF EXISTS alert_rules_kind_check;
ALTER TABLE alert_rules ADD CONSTRAINT alert_rules_kind_check CHECK (kind IN ('apm', 'metrics', 'logs', 'events', 'rum', 'heartbeat', 'probe', 'llm'));
