---
title: "AI observability"
description: "Cost, tokens, latency and agent runs of LLM calls read from GenAI spans, with prices and a budget."
order: 19
---

Cost, tokens, latency and errors of an account's LLM and agent calls, read from the traces the account already sends. The user sees an overview with breakdowns and advice, the most expensive agent runs with loops flagged, and a page to set model prices, a chargeback attribute and a monthly budget.

## At a glance

| | |
|---|---|
| Module id and flag | `llm`, `module.llm`, off by default in code (`offByDefault` in `apps/services/internal/features/features.go`; the manifest has no flag block). `infra/flags/modules.flagd.json` sets it on by default |
| Menu | AI observability: LLM overview (`/llm`), Agent runs (`/llm-runs`), Prices and budget (`/llm-prices`) |
| Portal | `apps/portal/src/pages/LlmOverview.jsx`, `LlmRuns.jsx`, `LlmPrices.jsx`, `apps/portal/src/lib/llm.js` |
| API | 7 routes under `/api/llm/` |
| Backend code | `apps/services/internal/api/llm.go`, `llm_routes.go`; package `apps/services/internal/llm`; alert kind `llm` in `apps/services/internal/alerts/eval.go` |
| Processes | `api` (queries and pricing), `alerter` (kind `llm`); `loadgen -llm=N` produces demo traffic |
| Background jobs | none |
| Stream jobs (Flink) | none |
| Storage | PostgreSQL `llm_prices`, `llm_settings`; usage is read from the spans in the tenant's VictoriaTraces |
| Open-source tools | VictoriaTraces (LogsQL), PostgreSQL |
| Needs modules | none in the manifest; it needs the capability `traces-store` |
| Tests | 4 test files (2 Go unit, 1 Go integration, 1 portal); e2e suite `e2e/suites/llm` (exact calls, tokens, cost, loops and runaways) |

## Write path

```mermaid
flowchart LR
    app["Service with GenAI instrumentation"] -->|"OTLP traces"| ingest["ingestion, Kafka, tenant-router"]
    ingest --> vt[("tenant VictoriaTraces")]
    admin["LlmPrices.jsx (admin)"] -->|"PUT /api/llm/prices, /api/llm/settings"| api["api (llm.go)"]
    api --> pg[("PostgreSQL llm_prices, llm_settings")]
    api --> audit["audit log"]
```

- Nothing is ingested for this module. It reads spans that carry `gen_ai.*` attributes (`apps/services/internal/llm/fields.go`). The ingestion path itself is described in `docs/llm.md` and was not traced here.
- A GenAI span is one with an operation, a model or a provider attribute. Operations `invoke_agent`, `create_agent` and `execute_tool` are counted but not priced (`IsModelCall`).
- Admins write prices and settings through `llmPricePut`, `llmPriceDelete` and `llmSettingsPut` in `apps/services/internal/api/llm.go`; the store is `apps/services/internal/llm/store.go`.
- Each of these writes creates an audit entry (`llm.price_set`, `llm.price_delete`, `llm.settings_update`).
- An account holds at most 200 price entries (`MaxPrices`).

## Read path

```mermaid
flowchart LR
    page["LlmOverview.jsx, LlmRuns.jsx"] -->|"GET /api/llm/overview, timeline, runs"| api["api (llm.go)"]
    api -->|"module.llm check"| gate["auth_modules.go"]
    api -->|"settings and price catalog"| pg[("PostgreSQL llm_prices, llm_settings")]
    api -->|"LogsQL stats, 12 s budget"| vt[("tenant VictoriaTraces")]
    api -->|"price rows"| price["internal/llm (prices.go, report.go)"]
    alerter["alerter, kind llm"] --> vt
```

- `llmOverview` loads the settings and the catalog, then runs three LogsQL queries in parallel (`BreakdownQuery`, `LatencyQuery`, `OverallLatencyQuery`) through `llm.Client` (`apps/services/internal/llm/client.go`), which posts to `/select/logsql/query`.
- `llm.BuildOverview` (`report.go`) prices the rows with the catalog: built-in list prices (`Builtin`, `PricesAsOf = "2026-11-08"`) with the account's entries on top (`prices.go`).
- With a monthly budget set and no service or model filter, one more query prices the calendar month (`llmBudget`).
- `llmRuns` runs three queries (top by tokens, top by calls, tool loops) and one more to price the traces found; the list is cut to 50 runs. Thresholds come from `llm_settings`.
- `advisor.go` proposes a cheaper model or prompt caching for groups with at least 20 calls.
- MCP tools `get_llm_overview` and `list_llm_runs` call the same routes.

## Data

- `llm_prices` (migration `034_llm.sql`): `tenant_id`, `model` (an id or a prefix), `provider`, `input`, `output`, `cache_read`, `cache_write` in US dollars per million tokens.
- `llm_settings`: `attribution` (for example `span_attr:app.team`), `monthly_budget`, `loop_tool_calls` (default 5), `runaway_calls` (default 25).
- Usage is never stored by this module. Retention is whatever the tenant's traces store keeps; the range is capped by `parseRange`.
- Fields read: `span_attr:gen_ai.request.model`, `span_attr:gen_ai.response.model`, `span_attr:gen_ai.usage.input_tokens`, `span_attr:gen_ai.usage.output_tokens`, cache token fields, `span_attr:gen_ai.tool.name`, `span_attr:gen_ai.agent.name`.

## When something is down

- VictoriaTraces unreachable: 503 with `Retry-After: 30` (`backendError` in `apps/services/internal/api/telemetry_backend_errors.go`).
- A query over the 12 s budget: 422 "query took too long".
- VictoriaTraces refuses a query for memory: `ErrTooBroad`, answered 422 asking for a narrower range or filters.
- Any other non-200 from the store: 502 with the status code.
- The month query for the budget fails: the overview still answers, and the budget block carries an `error` text.
- A model missing from the catalog is counted but costs nothing (`docs/llm.md`).
- No Flink job is involved.

## Maturity

Score: 4 of 5 (LLM overview, agent runs, prices, docs/maturity.md).

What works: cost maths exact ($1.80 for the sample); loops flagged. Price and settings changes are audited.
What is left:
- docs/maturity.md lists no open gap for these pages. Under Configuration as code it notes that LLM prices are not a config kind yet.
- No e2e suite under `e2e/suites` for the three pages. Seen in code.
- No test file for the handlers in `apps/services/internal/api/llm.go`. Seen in code.
- Result rows are capped at 20000 per query and 64 MiB per response (`client.go`). Seen in code.
- Next steps listed in `docs/llm.md`: time to first token, evaluation scores, budgets per team, a rollup for ranges of months.

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: the handlers are methods of `api.Server` and use its helpers (`parseRange`, `backendError`, `audit`, `backendURL`); `internal/alerts` and `cmd/alerter` import `internal/llm` directly for the alert kind; the tables live in the platform schema with a foreign key to `tenants`; the queries go straight to the tenant's VictoriaTraces, not through a platform query API.

## Decisions worth knowing

- Nothing new is ingested and nothing is precomputed: every view is a LogsQL stats query priced in the API (`docs/llm.md`).
- Account price entries win over the built-in list, even shorter prefixes (`docs/llm.md`, `apps/services/internal/llm/prices.go`).
- Cached tokens are taken out of input tokens and priced at the cache rates, because the conventions count them inside input (`docs/llm.md`).
- The module fails closed in code and is opened by the flag, so turning it off is one change in flagd (`apps/services/internal/features/features.go`).
- Filter values are quoted, never interpolated raw, and the attribution key must match a strict pattern (`apps/services/internal/llm/fields.go`).
