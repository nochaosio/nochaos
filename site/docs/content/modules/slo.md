---
title: "SLOs"
description: "Service level objectives with error budgets and multiwindow burn-rate alerts, computed over per-minute SLI rollups."
order: 16
---

The user defines service level objectives (availability or latency) for a service or one of its operations and sees the SLI, the error budget left, burn rates and multiwindow burn-rate alerts. An alert rule of kind `slo` can notify when the fast (page) or slow (ticket) burn alerts fire.

## At a glance

| | |
|---|---|
| Module id and flag | `slo`, `module.slo`, on by default |
| Menu | Reliability: SLOs (`/slos`) |
| Portal | `apps/portal/src/pages/Slos.jsx` (list, `SloDetail`, `SloEditor`), `apps/portal/src/components/SloChart.jsx`, `apps/portal/src/lib/slos.js` |
| API | 6 routes under `/api/slos` |
| Backend code | `apps/services/internal/api/analytics_slos.go`, `slo_eval.go`, `slo_alerts.go`, routes in `analytics_routes.go`; Flink code in `apps/flink-jobs/src/main/java/io/nochaos/oop/stream/slo` |
| Processes | `apps/services/cmd/api` (pages and preview), `apps/services/cmd/alerter` (slo alert rules, through `api.SLOAlerts`), Flink session cluster |
| Background jobs | `retention` every 5 minutes prunes `slo_sli_minute` after 35 days (shared job, table list in `apps/services/internal/api/retention.go`) |
| Stream jobs (Flink) | `trace-analytics` (shared job; the SLO part is `SloIndicators`) |
| Storage | PostgreSQL: `slos` (definitions), `slo_sli_minute` (per-minute SLI rollups written by Flink). Spans are read by Flink from the Kafka topic `otlp.traces` |
| Open-source tools | Flink, Kafka, PostgreSQL. The manifest also lists VictoriaMetrics; the Go code for this module does not query it (seen in code) |
| Needs modules | `apm` (manifest `requires.plugins`) |
| Tests | 4 Go test files, 1 portal test file, 4 Java test files, e2e suite `e2e/suites/slo` |

## Write path

```mermaid
flowchart LR
  spans["Kafka topic otlp.traces"] --> job["Flink trace-analytics"]
  job --> events["slo-events: Sli.event"]
  events --> adm["slo-admission: SliAdmission"]
  adm --> agg["slo-sli-minutes: SliAggregator"]
  agg --> sink["SliSink upsert"]
  sink --> min[("slo_sli_minute")]
  user["Slos.jsx editor or config as code"] --> api["POST, PUT /api/slos"]
  api --> defs[("slos")]
```

- `TraceAnalyticsJob` reads spans from `otlp.traces` and calls `SloIndicators.attach`. `submit-jobs.sh` submits it as `trace-analytics`.
- `Sli.event` keeps only SERVER and CONSUMER spans. A bad event is a span with status ERROR or HTTP 5xx (comment in `apps/services/internal/db/migrations/010_slos.sql`).
- `SliAdmission` bounds cardinality per tenant: 1000 services and 200 operations per service; the rest is folded into one "other" name.
- `SliAggregator` counts total, errors and a latency histogram per tenant, environment, service, operation and event-time minute, plus an all-operations row (`*`). `SliSink` upserts absolute counts, so a replay rewrites the same rows.
- `sloCreate` and `sloUpdate` (`analytics_slos.go`) validate with `sloDefinition` and store the definition. At most 100 SLOs per tenant. A latency threshold must be a histogram bound (`isLatencyBound`).

## Read path

```mermaid
flowchart LR
  page["Slos.jsx"] --> api["GET /api/slos, /api/slos/{id}, POST /api/slos/preview"]
  api --> gate["Module gate auth_modules.go"]
  gate --> q["listSLOs, evaluateDefinition, seriesFor"]
  q --> pg[("slos, slo_sli_minute")]
  q --> math["evaluateSLO in slo_eval.go"]
  alerter["cmd/alerter slo rule"] --> sa["SLOAlerts.EvaluateSLO"]
  sa --> pg
  sa --> math
```

- Definitions are evaluated at read time over the rollups, so a new or changed SLO applies at once to the history already collected.
- `evaluateSLO` (`slo_eval.go`) is pure math over good and bad counts: SLI, burn rate per window (5m, 30m, 1h, 2h, 6h, 1d, 3d and the SLO window), budget remaining, and four multiwindow alerts (`page_fast`, `page_slow`, `ticket_fast`, `ticket_slow`).
- Windows end at the last complete minute, 45 s behind now (`sloFlushLag`), because Flink flushes every 30 s.
- `SLOAlerts.EvaluateSLO` (`slo_alerts.go`) runs the same query and math for alert rules of kind `slo`. The rule value is the worst ratio of burn to threshold; it fires at 1.
- Every request is capped at 15 s (`sloQueryTimeout`). Charts have at most 360 points.
- The MCP tools `list_slos` and `get_slo` are defined in `apps/services/internal/mcp/tools.go`.

## Data

- `slos`: `id` (16 hex), `tenant_id`, `name` (unique per tenant), `environment`, `service`, `operation` (`*` = all), `sli` (availability or latency), `latency_threshold_ms`, `objective` (above 0.5, below 1), `window_days` (7, 14, 28 or 30), `version` (grows on every update).
- `slo_sli_minute`: primary key (`tenant_id`, `environment`, `service`, `operation`, `minute`), with `total`, `errors` and `hist` (latency histogram buckets). Kept 35 days; the longest SLO window is 30 days.
- No SLO status is stored. Status, budget and alerts are computed on every read.

## When something is down

- If the Flink job is not running, no new rows reach `slo_sli_minute`. The API keeps evaluating over the rows it has. A window with no traffic gives state `no_data`, and an slo alert rule gives "no data".
- A window longer than the data seen is computed over what exists; each alert says when its long window is partial and `coverage` says which share of the SLO window has history (`slo_eval.go`).
- With head sampling the counts are a sample of the traffic (comment in `Sli.java`).
- An slo rule whose SLO was deleted evaluates to an error with a message telling the user to delete or repoint the rule. `sloDelete` removes the rules that watch the SLO in the same transaction.
- A PostgreSQL error in an slo rule evaluation becomes the rule state `error`.
- Not verified: whether the portal shows a hint that the stream job is stopped.

## Maturity

Score: 4 of 5.

What works: with Flink running, SLI 93.9 % against a 99 % objective, budget and multiwindow burn alerts were verified. Deleting an SLO now removes the rules that watch it.
What is left:
- `docs/maturity.md` lists no open item for SLOs.
- Only two SLI types (availability, latency) and only over server and consumer spans; no SLO over a custom metric or a probe. Seen in code.
- The module depends on the shared `trace-analytics` job; when it stops, SLOs silently go to no data. Seen in code.
- The manifest lists VictoriaMetrics and the `metrics-store` capability, but the code reads PostgreSQL only. Seen in code.

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: the handlers are methods of `api.Server`; `cmd/alerter` imports `internal/api` to get `SLOAlerts`; `sloDelete` calls the alerts code (`deleteWatchingRules`); the SLI rollups are written by the shared Flink job `trace-analytics`, straight into a table of the platform database; the slo alert kind lives in the shared `alert_rules` table.

## Decisions worth knowing

- Flink writes generic per-minute rollups and the API evaluates any definition over them, so SLOs are edited without touching the job (`apps/flink-jobs/src/main/java/io/nochaos/oop/stream/slo/SloIndicators.java`).
- The burn-rate alerts follow the Google SRE workbook (chapter 5, table 5-8), with factors scaled to the SLO window and never below 1 (`apps/services/internal/api/slo_eval.go`).
- The latency SLI is exact because thresholds must be histogram bounds (`slo_eval.go`).
- Alerts and pages share one query and one math function, so a notification and the page it links to do not disagree (`apps/services/internal/api/slo_alerts.go`).
- The SLI population is entry points only (SERVER and CONSUMER spans); client spans would count a request twice (`apps/flink-jobs/src/main/java/io/nochaos/oop/stream/slo/Sli.java`).
