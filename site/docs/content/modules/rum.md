---
title: "Web vitals"
description: "Real user monitoring with Web Vitals, pages, errors and the session list of a web frontend."
order: 18
---

Real user monitoring for a customer's web app. A browser SDK sends session batches; the platform derives Core Web Vitals, errors, rage clicks, dead clicks and page views, and the portal shows them per period, per page and per session. The session list and the session detail page (without the recording) belong to this module.

## At a glance

| | |
|---|---|
| Module id and flag | `rum`, `module.rum`, on by default (`apps/services/plugins/rum/plugin.yaml`, `apps/services/internal/features/features.go`) |
| Menu | Frontend: Web vitals (`/rum`), Session replay (`/sessions`) |
| Portal | `apps/portal/src/pages/WebVitals.jsx`, `apps/portal/src/pages/Sessions.jsx`, `apps/portal/src/pages/SessionReplay.jsx` (detail page, shared with `replay`), `apps/portal/src/lib/rum.js` |
| API | 7 routes under `/api/rum/` and `/api/sessions` (list and one session) |
| Backend code | `apps/services/internal/api/rum.go`, `rum_sessions.go`, `rum_jobs.go`, `rum_routes.go`; packages `internal/rum`, `internal/rumstore`, `internal/collector`; alert kind `rum` in `internal/alerts/eval.go` |
| Processes | `rum-collector` (ingestion), `api` (reads and jobs), `alerter` (kind `rum`), `authz` behind Envoy at the edge |
| Background jobs | `rum-reap` (1 min), `rum-retention` (1 h), `rum-storage` (1 min), all in `internal/api/jobs.go` |
| Stream jobs (Flink) | none |
| Storage | PostgreSQL `rum_sessions`, `rum_page_views` (owned); increments into the shared `usage_minute` and `usage_day`; storage and quota state in Redis |
| Open-source tools | PostgreSQL (with `pg_trgm`), rrweb (event format the SDK sends), Envoy |
| Needs modules | none |
| Tests | 15 unit and integration test files (Go, SDK, portal); e2e `e2e/suites/web`, `e2e/suites/onboarding/browser-rum` |

## Write path

```mermaid
flowchart LR
    sdk["Browser SDK (apps/sdk-browser)"] -->|"POST /v1/rum/events"| envoy["Envoy and authz"]
    envoy -->|"x-tenant-id, x-oop-env"| col["rum-collector"]
    col -->|"analyse batch"| rum["internal/rum"]
    col -->|"ApplyFlush"| pg[("PostgreSQL rum_sessions, rum_page_views")]
    col -->|"every 5 s"| usage[("usage_minute, usage_day")]
```

- The SDK (`apps/sdk-browser/src/index.ts`, `transport.ts`, `vitals.ts`) sends batches with `session_id`, `seq`, rrweb events, optional `meta` and markers.
- `internal/collector/http.go` trusts the tenant and environment headers set at the edge. A request without a valid `x-tenant-id` gets 401. Bodies may be gzip; the 8 MiB limit applies after decompression.
- `internal/collector/service.go` (`Ingest`) validates the batch, refuses a first batch without a full snapshot, refuses timestamps more than 5 minutes ahead or older than the plan's session retention, and treats a repeated `seq` as a duplicate.
- `internal/rum/events.go` derives counters, markers, Web Vitals and page views. Browser, OS and device come from the user agent (`internal/rum/useragent.go`).
- `rumstore.ApplyFlush` (`internal/rumstore/store.go`) folds the aggregates into the session row and upserts page views.
- Ingested bytes and events are accumulated in memory and written to the usage tables every 5 seconds (`usageMeter`).

## Read path

```mermaid
flowchart LR
    page["WebVitals.jsx, Sessions.jsx"] -->|"GET /api/rum/*, /api/sessions"| api["api (rum.go, rum_sessions.go)"]
    api -->|"module.rum check"| gate["auth_modules.go"]
    api -->|"Overview, Vitals, Pages, Top, Search"| store["internal/rumstore"]
    store --> pg[("PostgreSQL rum_sessions, rum_page_views")]
    alerter["alerter, kind rum"] --> store
```

- `rumWindow` in `internal/api/rum.go` turns `range`, `env`, `attr.<key>` and `bots=include` into a `rumstore.Window`. The range is bounded by the plan's retention (`parseRange`).
- Statistics come from `internal/rumstore/stats.go` (overview, p75 per vital, pages, breakdowns, attribute facets).
- The session list uses `internal/rumstore/search.go`: keyset pagination, trigram text search, facets.
- `GET /api/sessions/{id}` returns the indexed session from `rumstore.Get`.
- The alerter evaluates `rum` rules from the same index (`internal/alerts/eval.go`, at least 5 samples).
- Two MCP tools read these routes: `get_frontend_overview` and `search_sessions` (`internal/mcp/tools.go`).

## Data

- `rum_sessions` (migration `016_rum_sessions.sql`, plus `018_rum_missing_seqs.sql`): one row per tenant and session. Key columns: `status`, `started_at`, `last_event_at`, `next_seq`, `missing_seqs`, `has_gaps`, `replay`, user and client fields, counters (`error_count`, `rage_click_count`, `dead_click_count`), `lcp_ms`, `cls`, `inp_ms`, `fcp_ms`, `ttfb_ms`, `attributes`, `markers`, `chunks`, `search_text`.
- `rum_page_views`: one row per session and URL, each vital keeps its worst value.
- Retention: 7 days for the `sessions` signal by default (the edition's limits can change it). `rum-retention` deletes whole tenant-days, objects first and index rows second.
- `rum-reap` closes sessions idle for 30 minutes or older than 8 hours (`internal/api/rum_jobs.go`).
- Customer DOM is not stored in PostgreSQL, only aggregates (comment in the migration).

## When something is down

- Plan lookup fails in the collector: the last known plan is used; with none known, the default plan with recording off (`planCache.get`).
- Storage sum query fails in the collector: the last known value or 0 is used and the batch goes through (`storageCache.get`).
- Usage flush fails: the pending numbers are put back and retried on the next flush.
- PostgreSQL or the object store is down: `/readyz` of the collector answers 503; an ingest error is answered with 500 "internal error".
- The browser closes mid-request: the writes still finish under a detached 30 s context (`detached` in `internal/collector/http.go`).
- No Flink job is involved, so the stream jobs being down does not affect this module.
- Behaviour of the portal pages when the API fails: not verified.

## Maturity

Score: 4 of 5 (Web vitals, docs/maturity.md).

What works: p75 values match the database.
What is left:
- docs/maturity.md lists no open gap for Web vitals.
- No Go test file targets the handlers in `internal/api/rum.go` and `rum_sessions.go` directly; coverage comes from `internal/collector/collector_integration_test.go` and the e2e suites. Seen in code.
- Hard limits: 5000 events per batch, 8 MiB per body, 500 sessions closed per reaper pass, 50 tenant-days per retention pass. Seen in code.
- A rate-limited or failed Redis call in `rum-storage` only skips that tenant. Seen in code.

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: the handlers and jobs are methods of `api.Server` in `internal/api`; the jobs are registered in the shared `jobs.go`; the collector writes the shared `usage_minute` and `usage_day` tables; `alerter` and `replay` read `rum_sessions` directly; the quota state lives in the platform Redis.

## Decisions worth knowing

- The chunk is written before the index row, so a crash leaves an orphan chunk and never a row that points at missing data (`apps/services/internal/collector/service.go`).
- The collector is its own service outside Kafka: an rrweb batch is hundreds of KB and its value is the recording (`docs/rum.md`).
- The session start is the first timestamp of the first batch, not what the client declares (`apps/services/internal/collector/service.go`).
- Headless browsers and crawlers get `device_type = bot` and are left out of the statistics unless `bots=include` is sent (`docs/rum.md`, `apps/services/internal/rum/useragent.go`).
- The ingestion key on the page is public by design: it only writes, and CORS accepts any origin (`apps/services/internal/collector/http.go`).
