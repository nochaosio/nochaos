---
title: "APM"
description: "Services, service map, traces, errors and failure patterns computed from spans."
order: 4
---

The user sees every service that sends spans: request rate, error rate, latency and Apdex (RED). From there the user opens the service map, searches traces and reads a span waterfall, and sees grouped errors and failure patterns (retry storms, circuit breakers, cascades). All of it is computed from spans; the customer sends no extra metrics.

## At a glance

| | |
|---|---|
| Module id and flag | `apm`, `module.apm`, on by default |
| Menu | APM: Services (`/services`), Service map (`/service-map`), Traces (`/traces`), Errors (`/errors`), Failure patterns (`/failure-patterns`) |
| Portal | `apps/portal/src/pages/Services.jsx`, `ServiceDetail.jsx`, `ServiceMap.jsx`, `Traces.jsx`, `TraceDetail.jsx`, `Errors.jsx`, `FailurePatterns.jsx`; helpers `apps/portal/src/lib/graph.js`, `traces.js`, `tracepending.js`, `failurepatterns.js` |
| API | 17 routes under `/api/red/`, `/api/traces/`, `/api/servicemap`, `/api/servicegraph`, `/api/errors`, `/api/failure-patterns`. The proxy `/jaeger/` is also gated by this module but is not in the manifest |
| Backend code | `apps/services/internal/api/telemetry_red.go`, `telemetry_traces.go`, `telemetry_errors.go`, `telemetry_servicemap.go`, `telemetry_correlate.go`, `telemetry_histogram.go`, `telemetry_backend_errors.go`, `analytics_servicegraph.go`, `analytics_failurepatterns.go`; package `apps/services/internal/redq` (the RED queries) |
| Processes | `apps/services/cmd/api` (handlers), `apps/services/cmd/tenant-router` (writes spans and span metrics to the tenant stores), `apps/services/cmd/alerter` (alert kind `apm`), `apps/services/cmd/mcp` (12 MCP tools) |
| Background jobs | `retention`, every 5 minutes (shared job): `error_minutes` 35 days, `service_graph_edges_minute` 15 days, `failure_patterns` 30 days |
| Stream jobs (Flink) | `trace-analytics` (service graph, failure patterns), `telemetry-insights` (error groups) |
| Storage | PostgreSQL: `error_groups`, `error_minutes`, `service_graph_edges_minute`, `failure_patterns`. Spans in the tenant VictoriaTraces. RED series in the tenant VictoriaMetrics |
| Open-source tools | VictoriaTraces, VictoriaMetrics, OpenTelemetry Collector (spanmetrics connector), Flink, Kafka, Jaeger UI |
| Needs modules | none. Three routes also need another module to be on: `/api/traces/{id}/logs` and `/api/red/services/{name}/logs` need `logs`, `/api/traces/{id}/metrics` needs `metrics` (`alsoNeeds` in `apps/services/internal/api/auth_modules.go`) |
| Tests | 16 Go test files, 4 portal test files, 14 Flink test classes; e2e suite `e2e/suites/apm` |

## Write path

```mermaid
flowchart LR
  app["Customer app (OTLP)"] --> gw["Pipeline collector"]
  gw --> router["tenant-router"]
  gw --> sm["spanmetrics connector"]
  gw -. "STREAM=1" .-> kafka["Kafka otlp.traces"]
  sm --> router
  router --> vt["VictoriaTraces (tenant)"]
  router --> vm["VictoriaMetrics (tenant)"]
  kafka --> ta["Flink trace-analytics"]
  kafka --> ti["Flink telemetry-insights"]
  ta --> pg["PostgreSQL"]
  ti --> pg
```

- The pipeline collector (`dev/config/pipeline.yaml`) sends spans to `tenant-router`, which writes to the tenant's VictoriaTraces. With `STREAM=1` (`dev/config/pipeline-stream.yaml`) it also produces them to the Kafka topic `otlp.traces` for Flink.
- The same collector runs the `spanmetrics` connector: delta, exponential histograms, one flush per 60 s, namespace `oop.red`. The result is `oop_red_calls_total` and `oop_red_duration_milliseconds`, stored in the tenant's VictoriaMetrics.
- Flink job `trace-analytics` (`apps/flink-jobs/src/main/java/io/nochaos/oop/stream/analytics/TraceAnalyticsJob.java`) reads `otlp.traces` once. Its `graph` part pairs CLIENT/SERVER and PRODUCER/CONSUMER spans into `service_graph_edges_minute`. Its `patterns` part writes one row per episode into `failure_patterns`.
- Flink job `telemetry-insights` groups error spans by fingerprint (`insights/ErrorGroups.java`, `ErrorGroupFunction.java`) and upserts `error_groups` and `error_minutes` every 30 s.
- VictoriaTraces also computes its own service graph (`-servicegraph.enableTask=true` in `infra/charts/tenant-stack/templates/storage.yaml`). It is the fallback for the map.
- In `make dev` one collector does the gateway and consume work without Kafka (`dev/config/pipeline.yaml`). Kafka and Flink only run with `STREAM=1` (`dev/config/pipeline-stream.yaml`).

## Read path

```mermaid
flowchart LR
  page["Portal page"] --> apijs["apps/portal/src/api.js"]
  apijs --> gate["API: session, module gate"]
  gate --> red["telemetry_red.go"]
  gate --> tr["telemetry_traces.go"]
  gate --> sg["analytics_servicegraph.go"]
  gate --> er["telemetry_errors.go, analytics_failurepatterns.go"]
  red --> vm["VictoriaMetrics"]
  tr --> vt["VictoriaTraces Jaeger API"]
  sg --> pg["PostgreSQL"]
  sg -. "fallback" .-> vt
  er --> pg
```

- Services and service detail call `/api/red/*`. `telemetry_red.go` builds MetricsQL with `redq` and runs the queries in parallel against the tenant's VictoriaMetrics. The services table and the overview are cached for 20 s per tenant, range and environment.
- Traces call `/api/traces/*`. `telemetry_traces.go` talks to the Jaeger query API that VictoriaTraces serves at `/select/jaeger/api`. Search walks time windows backwards under a 10 s budget. A service is required.
- The service map page calls `/api/servicegraph` and `/api/servicegraph/edge`. `analytics_servicegraph.go` reads `service_graph_edges_minute`. With no stream rows in the range it reads the VictoriaTraces dependencies and overlays RED numbers (`source: "traces"`). `/api/servicemap` (`telemetry_servicemap.go`, the MCP tool `get_service_map`) reads the same edges through `graphRows`, so agents and the page see the same map.
- Errors and failure patterns read PostgreSQL only (`telemetry_errors.go`, `analytics_failurepatterns.go`).
- Trace to logs, trace to metrics and service logs are in `telemetry_correlate.go`.

## Data

- VictoriaMetrics (tenant): `oop_red_calls_total`, `oop_red_duration_milliseconds` (vmrange buckets). Labels used: `service_name`, `deployment_environment_name`, `span_name`, `span_kind`, `status_code`. RED counts server and consumer spans only (`redq.ServerSel`). One sample per series per 60 s. Apdex threshold is 500 ms.
- VictoriaTraces (tenant): raw spans. Retention comes from the plan (`-retentionPeriod` in the tenant-stack chart).
- `error_groups`: key `(tenant_id, fingerprint)`; environment, service, operation, error_type, message, stacktrace, first_seen, last_seen, total, sample_traces. No time retention rule in `retention.go`.
- `error_minutes`: key `(tenant_id, fingerprint, minute)`, count. Kept 35 days.
- `service_graph_edges_minute`: key `(tenant_id, environment, client, server, connection_type, minute)`; calls, errors, client and server latency sums and histograms. Kept 15 days.
- `failure_patterns`: key `(tenant_id, id)`; kind (`retry_storm`, `circuit_breaker`, `cascade`), caller, callee, status, confidence, severity, evidence, sample_traces. Kept 30 days by `started_at`.
- Allowed ranges: 15m to 30d, capped by the plan's metric retention (`parseRange`).

## When something is down

- VictoriaMetrics fails: `/api/red/*` and `/api/servicemap` answer 502 with "metrics backend: ...". The RED caches set no stale window, so a failed reload is an error.
- VictoriaTraces fails (`backendError` in `telemetry_backend_errors.go`): connection refused is 503 with `Retry-After: 30`; a timeout or a too broad search is 422 with a hint to narrow it; another non-2xx status is 502.
- A trace id not found yet: 404 with `pending: true` when the trace is younger than 2 minutes or has no start time. The portal retries.
- Stream jobs not running, service map: falls back to the VictoriaTraces dependencies, without per-edge latency. If that also fails the answer is an empty graph with a note.
- Stream jobs not running, errors: the list is empty. The API does not say the pipeline is stopped.
- Stream jobs not running, failure patterns: an episode still `active` with no update for 10 minutes is returned with `stale: true`.
- `error_groups.total` restarts when the Flink job loses its state. The API returns the greater of that total and the sum of stored minutes (`errorTotalSQL`).

## Maturity

Score: 4 of 5 for Services, Service map, Traces and Errors; 3 of 5 for Failure patterns (docs/maturity.md, 2026-11-23). The catalog entry records 3, the lowest.

What works: RED numbers matched what the testers sent (28 requests, 7 errors, 25 %, Apdex 0.75). The map applies the environment filter and its request count matches the overview. Errors-only trace search found the exact 11 traces. With the stream jobs: 12 error groups, 1.5k occurrences; 3 failure patterns mined.
What is left:
- Services: throughput averages the whole range.
- Service map: an edge between services present in several environments counts all of them.
- Traces: an invalid min duration was reported as silently ignored (the code now answers 400 for an unparsable `minDuration`; not re-tested). An unknown id waits 40 s, by design (#66).
- Errors: without Flink the page is silently empty, no "pipeline not running" state.
- Failure patterns: detail page not deeply verified.
- Seen in code: no Go test file for `telemetry_errors.go` and no Flink test for the error grouping in `insights/`.
- Seen in code: hard limits. 200 error groups and 200 patterns per list, 5000 aggregated edges, 1000 nodes, 500 traces per search.

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: every handler is a method of `api.Server` in `apps/services/internal/api`. `redq` and the query helpers of `telemetry_red.go` are used by other modules (catalog, infrastructure, alerts). The `trace-analytics` Flink job is shared with `slo` and `deployments`, and `telemetry-insights` also feeds the home page. The retention list and the account deletion list name the tables in shared code.

## Decisions worth knowing

- RED uses delta span metrics with one flush per minute, equal to the storage resolution. A 15 s flush made counts read about a quarter of the calls (`dev/config/pipeline.yaml`, `apps/services/internal/redq/redq.go`, `docs/red-semantics.md`).
- Exponential histograms are used because fixed buckets made a 300 ms service read p95 = 487 ms (`dev/config/pipeline.yaml`).
- The service map was rebuilt from CLIENT/SERVER pairs in Flink (D35); the VictoriaTraces graph (D23) stays as the fallback (`docs/decisions.md`).
- Error tracking is done in Flink so counts stay exact at high volume and the page only reads PostgreSQL (D24, `docs/decisions.md`).
- User-actionable backend errors are 422, not 502 or 504, because Cloudflare replaces the body of those (`apps/services/internal/api/telemetry_backend_errors.go`).
