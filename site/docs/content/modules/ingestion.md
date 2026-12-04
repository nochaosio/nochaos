---
title: "Ingestion"
description: "The shared path of every signal, from the edge and key check through the collectors, Kafka and tenant-router to the tenant stores, with the usage stream jobs."
order: 20
---

The shared path every signal takes before a module sees it. It is not a module and has no flag. It accepts OTLP (gRPC and HTTP) and JSON events on one host, finds the account from the API key, enforces status, rate and payload limits, buffers in Kafka and writes into the stores of the right account. Stream jobs count usage on the way.

## At a glance

| | |
|---|---|
| Module id and flag | `ingestion`, no flag (core, always on) |
| Menu | none. The Overview shows an ingestion panel fed by `GET /api/usage/stream` |
| Portal | `apps/portal/src/components/IngestionPanel.jsx`, `apps/portal/src/components/LiveIntake.jsx`, `apps/portal/src/lib/ingestion.js`, `apps/portal/src/lib/intake.js` |
| API | No portal API of its own. Public endpoints on the ingest host: `/v1/traces`, `/v1/metrics`, `/v1/logs`, `/v1/events`, the three OTLP gRPC `Export` methods, `/v1/rum/*` (rum module). Envoy calls `authz` at `/check<path>` |
| Backend code | `apps/services/internal/authz`, `apps/services/internal/router`, `apps/services/internal/privacy`, `apps/services/internal/backends`; Flink packages `usage`, `insights`, `common` under `apps/flink-jobs/src/main/java/io/nochaos/oop/stream` |
| Processes | Envoy (edge), `authz` (`apps/services/cmd/authz`), OpenTelemetry Collector gateways `gw-traces`, `gw-metrics`, `gw-logs`, Vector `gw-events`, Kafka, consumer collectors and Vector, `tenant-router` (`apps/services/cmd/tenant-router`), Flink session cluster |
| Background jobs | In the API (`apps/services/internal/api/jobs.go`): `events-ready` (5 s), `retention` (5 min, prunes `usage_minute` among others) |
| Stream jobs (Flink) | `usage-aggregator`, `telemetry-insights` (list in `apps/flink-jobs/submit-jobs.sh`); an edition can add jobs from its own jar through `jobs.d` |
| Storage | PostgreSQL: `usage_minute`, `usage_day`, `insights_day`, `insights_services`, `error_groups`, `error_minutes`. Redis: key cache source, tenant state, live usage. Kafka topics. Telemetry lands in the tenant's VictoriaMetrics, VictoriaLogs, VictoriaTraces and ClickHouse |
| Open-source tools | Envoy, OpenTelemetry Collector Contrib, Vector, Apache Kafka, Apache Flink, Redis, PostgreSQL |
| Needs modules | `platform` (keys, environments, account status, plans) |
| Tests | 9 Go test files in `internal/authz`, 5 in `internal/router`, Flink tests for usage, script `tests/stream.sh`, e2e suites `e2e/suites/onboarding`, `e2e/suites/settings` |

## Write path

```mermaid
flowchart LR
  app["Customer app, OTLP or JSON"] --> envoy["Envoy edge"]
  envoy --> authz["authz ext_authz"]
  authz --> redis[("Redis")]
  authz --> adm[("PostgreSQL ingestion_admission")]
  envoy --> gw["Pipeline collector, spanmetrics, events Vector"]
  gw --> router["tenant-router"]
  gw -. "STREAM=1" .-> kafka[("Kafka otlp.* and events.raw")]
  router --> stores[("Tenant stores")]
  kafka --> flink["Flink usage, insights"]
  flink --> pg[("PostgreSQL and Redis")]
```

1. Envoy routes each signal by exact path (`dev/config/envoy.yaml`) and calls `authz` first.
2. `authz` (`internal/authz/authz.go`) hashes the key, looks it up in a local cache (fresh 5 s) then Redis, checks the account status, the payload guards and the rate limit, and answers 200 with `x-tenant-id` and `x-oop-env`. Payload limits are checked before anything reaches Kafka (`limits.go`: nesting 32, 128 attributes; over a limit answers 400).
3. The pipeline collector (`dev/config/pipeline.yaml`) stamps `tenant.id` and `deployment.environment.name` from the request metadata and sends to `tenant-router`. It also produces the RED metrics from spans with the `spanmetrics` connector.
4. With `STREAM=1` the overlay `dev/config/pipeline-stream.yaml` also produces every signal to Kafka (`otlp.*`, `required_acks: -1`) for the Flink jobs.
5. `tenant-router` (`internal/router/router.go`) picks the backend from the `x-tenant-id` header, or splits spanmetrics batches by the `tenant.id` attribute. It applies the account's privacy policy and drops data of inactive accounts (`tenantgate.go`).
6. With the stream on, the Flink jobs read those topics: `usage-aggregator` counts bytes and items, `telemetry-insights` keeps services, counts and error groups.

`make dev` runs this as one collector without Kafka; `STREAM=1` adds Kafka and Flink (`dev/compose.yaml`, profile `stream`). The Helm charts (nochaos-helm-charts) use the same single-collector pipeline, with Kafka from the `nochaos-stream` chart when the stream is on.

## Read path

```mermaid
flowchart LR
  panel["IngestionPanel.jsx on the Overview"] --> stream["GET /api/usage/stream"]
  stream --> live[("Redis live usage")]
  usage["Usage page"] --> day[("PostgreSQL usage_day")]
  mods["Modules"] --> stores[("Tenant stores")]
```

- Ingestion has no screens. What it produces is read by others.
- The Overview panel reads the live usage stream (`/api/usage/stream`).
- Modules read the telemetry from the tenant stores through the API, never from Kafka.

## Data

- Kafka topics (`docs/architecture.md`): `otlp.traces`, `otlp.metrics`, `otlp.logs`, `events.raw`, `platform.usage`, `platform.storage-usage`, and `dlq.*`. In the cluster: 6 partitions, 24 h retention, replication 3 (per the doc; `dev/compose.yaml` creates 3 partitions, replication 1).
- `usage_minute` and `usage_day`: bytes and items per account and signal, upserted with `GREATEST` (`UsageAggregatorJob.java`). `usage_minute` is kept 35 days (`apps/services/internal/api/retention.go`).
- RED series: `oop_red_calls_total` and `oop_red_duration_milliseconds_*`, delta temporality, flushed every 60 s.
- Limits: 4 MiB per request on the wire, 32 MiB after decoding (`maxBody` in `router.go`, collector config).

## When something is down

- Redis down: `authz` answers from its cache for up to 60 s (`StaleFor`), then 503.
- Key revoked or account stopped: every `authz` replica drops its cache entry on a pub/sub message; the 5 s cache covers a lost message (`docs/architecture.md`).
- Kafka not acknowledging: the gateway does not answer 2xx, the client gets an error and its SDK retries (`docs/architecture.md`; not tested here).
- Tenant backend unreachable or not 2xx: `tenant-router` answers 503 to the consumer, whose exporter retries (`max_elapsed_time: 5m` in `dev/config/pipeline.yaml`). The router has a counted "dropped tenant batch" path; the exact conditions were not verified.
- Inactive account with data already in Kafka: the router drops it and counts `oop_router_dropped_total{reason="tenant_inactive"}`.
- Data without a valid tenant goes to `dlq.<signal>` (`docs/architecture.md`; not verified in the collector configs).
- `authz` shutting down hands unused leased allowance back to PostgreSQL (`cmd/authz/main.go`).

## Maturity

Score: not assessed (no row of its own in `docs/maturity.md`).

What works, from rows that touch it: a revoked key is refused at ingestion within 1.6 s; data privacy masking is verified in storage; numbers the testers sent arrive exactly in services, logs, hosts and events.
What is left:
- The Overview ingestion card reads 0 without the usage pipeline, with no "pipeline not running" state (`docs/maturity.md`).
- One Flink session cluster is shared by all jobs and tenants (seen in `apps/flink-jobs/submit-jobs.sh` and the `nochaos-stream` chart of nochaos-helm-charts).

Migration to a plugin: does not apply. The catalog entry uses step 0. In the plugin contract this path is what the capabilities `metrics-store`, `logs-store`, `traces-store`, `events-store` and `stream-aggregation` stand for (`DefaultCapabilities` in `apps/services/internal/api/plugins.go`).
What blocks the next step: `telemetry-insights` writes `error_groups` and `error_minutes`, which the apm module reads, and `trace-analytics`, `log-patterns` and `schema-drift` share the same cluster and `common` package. `docs/migration/README.md` lists "stream aggregation as a capability" as an SDK gap.

## Decisions worth knowing

- The tenant never comes from the client: `x-tenant-id` and `x-oop-env` from `authz` overwrite whatever was sent (`docs/architecture.md`, principle 2).
- Inactive accounts are refused at `authz`, before Kafka, so a client never gets a 200 for dropped data; the router check is a safety net (`internal/authz/authz.go`).
- Payload limits exist because one log nested 5000 levels deep stopped every Flink job for 58 minutes on 2026-11-05 (`internal/authz/limits.go`).
- spanmetrics flushes once per 60 s, equal to the store's dedup interval, or RED counts read too low (`dev/config/pipeline.yaml`).
