---
title: "Metrics"
description: "Metrics explorer that runs PromQL and MetricsQL over the tenant's VictoriaMetrics."
order: 12
---

The user gets a metrics explorer that runs PromQL and MetricsQL over the account's own VictoriaMetrics.
It has several queries per page, legend formats, a metrics browser, a graph or table view and an environment picker.

## At a glance

| | |
|---|---|
| Module id and flag | `metrics`, `module.metrics`, on by default |
| Menu | Explore: Metrics (`/metrics`) |
| Portal | `apps/portal/src/pages/Embedded.jsx` (`MetricsPage`), `apps/portal/src/components/NativeExplore.jsx` (`NativeMetrics`), `apps/portal/src/lib/explore.js`, `apps/portal/src/lib/promql.js`, `apps/portal/src/lib/promgroup.js` |
| API | 2 routes under `/api/query/metrics` |
| Backend code | `apps/services/internal/api/telemetry_query.go` (`queryMetrics`, `queryMetricLabels`), `apps/services/internal/api/telemetry_red.go` (`queryEnv`) |
| Processes | `apps/services/cmd/api` (read), `apps/services/cmd/tenant-router` (write), `apps/services/cmd/authz` (ingestion auth) |
| Background jobs | none |
| Stream jobs (Flink) | none |
| Storage | No PostgreSQL table. Series: VictoriaMetrics, one per tenant |
| Open-source tools | VictoriaMetrics, OpenTelemetry Collector, Kafka, Grafana |
| Needs modules | none |
| Tests | 5 unit test files, e2e suite `e2e/suites/metrics` |

## Write path

```mermaid
flowchart LR
  sdk["OTLP client"] --> edge["Envoy + authz"]
  edge --> gw["pipeline collector"]
  gw --> router["tenant-router /v1/metrics"]
  router --> vm["VictoriaMetrics (tenant)"]
```

- The pipeline collector (`dev/config/pipeline.yaml`) receives OTLP and posts to `tenant-router`. With `STREAM=1` it also writes to the Kafka topic `otlp.metrics` (`dev/config/pipeline-stream.yaml`).
- `apps/services/internal/router/router.go` forwards `/v1/metrics` to the tenant's VictoriaMetrics at `/opentelemetry/v1/metrics`.
- With an `x-tenant-id` header the router is a plain proxy. Without it (RED metrics from spanmetrics) it decodes the body and splits it by the `tenant.id` resource attribute.

## Read path

```mermaid
flowchart LR
  page["/metrics NativeMetrics"] --> q["GET /api/query/metrics"]
  q --> gate["module gate + query limit"]
  gate --> vm["VictoriaMetrics /api/v1/query_range"]
  page --> l["GET /api/query/metrics/labels"]
  l --> vm2["VictoriaMetrics /api/v1/labels"]
  page2["/metrics Grafana view"] --> gf["/grafana/ proxy"]
```

- `MetricsPage` in `apps/portal/src/pages/Embedded.jsx` shows the native explorer by default and a Grafana Explore frame as an option.
- `NativeMetrics` keeps queries A, B, C in the URL as `q` params and calls `GET /api/query/metrics` for each one.
- `queryMetrics` (`telemetry_query.go`) accepts a relative range or an absolute `from` and `to`, picks a step of at least one minute and at most 300 points, and applies the environment through the store (`queryEnv` in `telemetry_red.go`).
- The answer is cut to 100 series and says so in `truncated`. The call has a 10 second timeout.
- `queryMetricLabels` returns metric names, label names (`label=*`) or label values, at most 1000.
- The same routes back the MCP tools `query_metrics` and `list_metric_labels` (`apps/services/internal/mcp/tools.go`).

## Data

- Series live in the tenant's VictoriaMetrics. Nothing is stored in PostgreSQL for this module.
- Retention comes from the tenant-stack chart: `-retentionPeriod` in days (`infra/charts/tenant-stack/templates/storage.yaml`, and `metrics-cluster.yaml` for the cluster layout). Default 30 days in `infra/charts/tenant-stack/values.yaml`.
- The default query of the page reads `oop_red_calls_total`, a RED series from spanmetrics.

## When something is down

- VictoriaMetrics unreachable: 503 with `Retry-After: 30`. A timeout: 422 asking for a shorter range (`apps/services/internal/api/telemetry_backend_errors.go`).
- A query the store rejects: 400 with the store's message, "for whoever wrote it".
- More than 6 heavy queries per session or 20 per account in flight: 429 (`apps/services/internal/api/query_limit.go`).
- Flink is not part of this module. The explorer works without the stream jobs.

## Maturity

Score: 4 of 5 (Metrics explorer).

What works: environment picker added and applied to every selector (API checked: 1 series against 0).
What is left:
- docs/maturity.md lists no open item for the metrics explorer.
- `queryMetricLabels` scopes only an MCP key's environment, not the page's environment picker (seen in code).
- Series are cut at 100 and points at 300 per query, fixed constants in `apps/services/internal/api/mcp.go` (seen in code).
- The query limit is per API replica (seen in code and in docs/maturity.md).

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: the handlers are methods of `api.Server`; `queryEnv` lives in `telemetry_red.go`, which belongs to APM; the limits live in `mcp.go`; `NativeExplore.jsx` is shared with logs and dashboards; the Grafana proxy route `/grafana/` is shared with dashboards.

## Decisions worth knowing

- "Metrics has no API of its own for the portal": only the raw queries the native explorer and the MCP server use are gated by the module (`apps/services/internal/api/auth_modules.go`).
- The environment picker scopes every selector with a VictoriaMetrics extra label; an MCP key's own environment always wins (`telemetry_query.go`).
- A transport error or timeout is the platform's fault and goes through `backendError`; any other error is the query's own and is returned as 400 (`telemetry_query.go`).
- The trace's Metrics tab (`/api/traces/{id}/metrics`) answers only while both `apm` and `metrics` are on (`alsoNeeds` in `auth_modules.go`).
