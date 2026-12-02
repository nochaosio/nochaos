---
title: "Logs"
description: "Log explorer (LogsQL over the tenant's VictoriaLogs) and log patterns mined from the stream by a Flink job."
order: 11
---

The user gets a log explorer that runs LogsQL over the account's own VictoriaLogs, with level chips, a volume chart, live tail and export.
The user also gets Log patterns: the templates the log lines repeat, mined from the stream, with counts, new and surging flags.

## At a glance

| | |
|---|---|
| Module id and flag | `logs`, `module.logs`, on by default |
| Menu | Explore: Logs (`/logs`), Log patterns (`/log-patterns`) |
| Portal | `apps/portal/src/pages/Embedded.jsx` (`LogsPage`), `apps/portal/src/components/NativeExplore.jsx` (`NativeLogs`), `apps/portal/src/pages/LogPatterns.jsx`, `apps/portal/src/lib/explore.js`, `apps/portal/src/lib/logpatterns.js` |
| API | 4 routes under `/api/query/logs` and `/api/logs/patterns` |
| Backend code | `apps/services/internal/api/telemetry_query.go` (`queryLogs`, `queryLogFields`), `apps/services/internal/api/analytics_logpatterns.go`, `apps/services/internal/api/retention.go` |
| Processes | `apps/services/cmd/api` (read), `apps/services/cmd/tenant-router` (write), `apps/services/cmd/authz` (ingestion auth) |
| Background jobs | `retention`, every 5 minutes (prunes the log pattern tables, shared with other stream tables) |
| Stream jobs (Flink) | `log-patterns` |
| Storage | PostgreSQL: `log_patterns`, `log_pattern_minutes`, `log_pattern_events`. Log lines: VictoriaLogs, one per tenant |
| Open-source tools | VictoriaLogs, OpenTelemetry Collector, Kafka, Flink, Grafana |
| Needs modules | none |
| Tests | 5 Go and portal unit test files plus 6 Flink test classes, e2e suite `e2e/suites/logs` |

## Write path

```mermaid
flowchart LR
  sdk["OTLP client"] --> edge["Envoy + authz"]
  edge --> gw["pipeline collector"]
  gw --> router["tenant-router /v1/logs"]
  gw -. "STREAM=1" .-> kafka["Kafka otlp.logs"]
  router --> vl["VictoriaLogs (tenant)"]
  kafka --> flink["Flink log-patterns"]
  flink --> pg["PostgreSQL log_patterns*"]
```

- The pipeline collector (`dev/config/pipeline.yaml`) stamps `tenant.id` and the environment from request metadata, derives a `level` attribute from the OTLP severity (`transform/level`) and posts to `tenant-router`. With `STREAM=1` it also writes to the Kafka topic `otlp.logs` (`dev/config/pipeline-stream.yaml`).
- `apps/services/internal/router/router.go` forwards `/v1/logs` to the tenant's VictoriaLogs at `/insert/opentelemetry/v1/logs`. It applies the tenant's privacy masker first.
- The Flink job `LogPatternsJob` (`apps/flink-jobs/src/main/java/io/nochaos/oop/stream/logpatterns`) reads the same topic, masks each line, runs Drain per tenant, environment and service, and upserts three PostgreSQL tables.

## Read path

```mermaid
flowchart LR
  page["/logs NativeLogs"] --> q["GET /api/query/logs"]
  q --> gate["module gate + query limit"]
  gate --> vl["VictoriaLogs /select/logsql/query"]
  pat["/log-patterns"] --> p["GET /api/logs/patterns"]
  p --> pg["PostgreSQL log_patterns*"]
  page2["/logs Grafana view"] --> gf["/grafana/ proxy"]
```

- `LogsPage` in `apps/portal/src/pages/Embedded.jsx` shows the native explorer by default and a Grafana Explore frame as an option. Phones always get the native one (`useExplorerUi`).
- `NativeLogs` calls `GET /api/query/logs` twice: one stats query for the volume chart and one for the lines. `GET /api/query/logs/fields` feeds autocomplete.
- `queryLogs` (`telemetry_query.go`) adds the time range and the environment filter, calls VictoriaLogs with a 10 second timeout and returns at most 500 rows and 4 MiB.
- `logPatternsList` and `logPatternGet` (`analytics_logpatterns.go`) read only PostgreSQL. The list polls every 30 seconds in `LogPatterns.jsx`.
- The same routes back the MCP tools `query_logs`, `list_log_fields`, `list_log_patterns` and `get_log_pattern` (`apps/services/internal/mcp/tools.go`).

## Data

- Log lines live in the tenant's VictoriaLogs. Retention comes from the tenant-stack chart: `-retentionPeriod` in days and `-retention.maxDiskSpaceUsageBytes` (`infra/charts/tenant-stack/templates/storage.yaml`, defaults 7 days and 20 GB in `values.yaml`).
- `log_patterns`: key `(tenant_id, id)`, with `environment`, `service`, `template`, `severity`, `example` (masked), `first_seen`, `last_seen`, `total`, `bytes`, `is_new_until`. Kept 30 days after `last_seen`.
- `log_pattern_minutes`: key `(tenant_id, id, minute)`, with `count` and `bytes`. Kept 15 days.
- `log_pattern_events`: key `(tenant_id, id, kind, at)`, kind is `new` or `surge`. Kept 30 days.
- Migration: `apps/services/internal/db/migrations/013_log_patterns.sql`. Retention rules: `apps/services/internal/api/retention.go`.

## When something is down

- VictoriaLogs unreachable: `backendError` answers 503 with `Retry-After: 30` ("backend unavailable"). A timeout answers 422 that tells the user to shorten the range (`apps/services/internal/api/telemetry_backend_errors.go`).
- VictoriaLogs rejects the query: 400 with the store's own message.
- Flink not running: the pattern routes still answer from PostgreSQL. The list shows what was mined before and goes empty as the range moves on. There is no freshness signal.
- Privacy policy unknown in `tenant-router`: the request is retried, never stored unmasked (comment in `router.go`).
- More than 6 heavy queries per session or 20 per account in flight: the extra one gets 429 (`apps/services/internal/api/query_limit.go`).

## Maturity

Score: Log explorer (native) 4 of 5, Log explorer (Grafana) 4 of 5, Log patterns 3 of 5.

What works: exact counts, level chips, environment, trace links, export, live tail. In Grafana, levels and volume show. 21 patterns mined with Flink in the campaign.
What is left:
- Log patterns: bare 404 page, no freshness signal without Flink.
- Live tail is a re-run of the query every 5 seconds, not a stream (seen in code, `NativeExplore.jsx`).
- `GET /api/query/logs` takes only relative ranges, no `from` and `to` like the metrics route (seen in code).
- The query limit is per API replica (seen in code and in docs/maturity.md).

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: the handlers are methods of `api.Server` in `internal/api`; the limits (`logsMaxRows`, `logsMaxBytes`) live in `mcp.go`; the pattern tables sit in the shared migrations and the shared `retention.go` list; the Flink job ships in the shared jar submitted by `apps/flink-jobs/submit-jobs.sh`; `NativeExplore.jsx` is shared with metrics and dashboards.

## Decisions worth knowing

- The pattern job masks lines in the decoder, before state, so templates and examples never hold raw values (`LogPatternsJob.java`, `013_log_patterns.sql`).
- All-time totals are `GREATEST(job total, sum of stored minutes)`, because the job's running totals restart from zero after a state loss (`analytics_logpatterns.go`, `logPatternTotalsSQL`).
- The pipeline collector sets `level` from `severity_text` or `severity_number`, because Grafana's explorer reads `level` and VictoriaLogs stores `severity_text` (`transform/level` in `dev/config/pipeline.yaml`, issue #65).
- An MCP key's own environment always wins over the request's environment (`telemetry_query.go`).
- The BFF drops the `Origin` header before Grafana, which would otherwise answer "origin not allowed" when the portal is reached by another name (`apps/services/internal/api/telemetry_proxy.go`).
