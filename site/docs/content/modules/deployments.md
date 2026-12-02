---
title: "Deployments"
description: "New versions of a service found from service.version on spans, with a regression verdict per operation."
order: 6
---

The user sees every new version of a service, found from the `service.version` attribute on spans. Each deployment shows the rollout share, a comparison of every operation with the previous version, and a verdict (regression, improvement, neutral, inconclusive). No deploy hook or CI integration is needed.

## At a glance

| | |
|---|---|
| Module id and flag | `deployments`, `module.deployments`, off by default (`offByDefault` in `apps/services/internal/features/features.go`) |
| Menu | APM: Deployments (`/deployments`) |
| Portal | `apps/portal/src/pages/Deployments.jsx` (list and detail), `apps/portal/src/lib/deployments.js`. `apps/portal/src/pages/ServiceDetail.jsx` draws deployment markers on its charts when the module is on |
| API | 2 routes: `GET /api/deployments`, `GET /api/deployments/{id}` |
| Backend code | `apps/services/internal/api/analytics_deployments.go`; routes in `apps/services/internal/api/analytics_routes.go` |
| Processes | `apps/services/cmd/api` (handlers), `apps/services/cmd/mcp` (tools `list_deployments`, `get_deployment`) |
| Background jobs | `retention`, every 5 minutes (shared job): `deployments` and `deployment_operations` kept 90 days |
| Stream jobs (Flink) | `trace-analytics` (package `deploy`) |
| Storage | PostgreSQL: `deployments`, `deployment_operations`. No telemetry store is read by the API |
| Open-source tools | Flink, Kafka, PostgreSQL |
| Needs modules | `apm` (declared in the manifest) |
| Tests | 2 Go test files, 1 portal test file, 4 Flink test classes; e2e covered inside `e2e/suites/apm` |

## Write path

```mermaid
flowchart LR
  app["Customer app (spans with service.version)"] --> gw["Gateway collectors"]
  gw --> kafka["Kafka otlp.traces"]
  kafka --> decode["trace-analytics: decode spans"]
  decode --> limiter["ServiceLimiter"]
  limiter --> tracker["DeployTracker + Verdicts"]
  tracker --> sink["DeploymentSink"]
  sink --> pg["PostgreSQL: deployments, deployment_operations"]
```

- `trace-analytics` decodes spans from `otlp.traces` (`apps/flink-jobs/src/main/java/io/nochaos/oop/stream/analytics/TraceAnalyticsJob.java`).
- `deploy/DeployRegression.java` keeps server-side spans that carry a `service.version`. `ServiceLimiter.java` admits at most 2000 (environment, service) pairs per tenant.
- `DeployTracker.java` is keyed by tenant, environment and service. A version not seen before becomes a deployment once the service already had at least 100 spans. It tracks at most 100 operations and 20 versions per service.
- `Verdicts.java` judges each operation at 5, 15 and 30 minutes against one control: the previous version serving at the same time (canary), else the previous version in the 30 minutes before.
- `DeploymentSink.java` upserts absolute values into `deployments` and `deployment_operations`. The tracker flushes every minute.

## Read path

```mermaid
flowchart LR
  page["Deployments.jsx"] --> apijs["apps/portal/src/api.js"]
  apijs --> gate["API: session, module gate"]
  gate --> h["analytics_deployments.go"]
  h --> pg["PostgreSQL"]
  mcp["MCP client"] --> gate
```

- The list calls `GET /api/deployments?range=&env=&service=&verdict=&status=`. It returns deployments started in the range, or still in progress with traffic in the range, newest first, at most 500. The timeline is cut from the summary in the list.
- The detail calls `GET /api/deployments/{id}`. The id must be 16 hex characters. It returns the deployment, its rollout timeline and up to 200 operations, sorted regressions first.
- Both handlers only read PostgreSQL. They do not query VictoriaTraces or VictoriaMetrics.

## Data

- `deployments`: key `(tenant_id, id)`; environment, service, version, previous_version, started_at, last_seen, status (`in_progress`, `completed`, `rolled_back`), verdict (`pending`, `regression`, `improvement`, `neutral`, `inconclusive`), verdict_at, comparison (`concurrent`, `baseline`, `none`), new_share, summary (jsonb: baseline, concurrent, candidate, verdict counts, checkpoint, per-minute timeline).
- `deployment_operations`: key `(tenant_id, deployment_id, operation)`; baseline, concurrent, candidate (jsonb with count, errors, error_rate, p50_ms, p95_ms, hist), verdict, reasons.
- Retention: 90 days for both tables (`apps/services/internal/api/retention.go`), by `started_at` and `updated_at`.
- Verdict rules (`Verdicts.java`): at least 50 requests on each side; errors need |z| >= 2.58 and a change of one percentage point; latency needs a 20 % and 10 ms change on p50 or p95.

## When something is down

- Stream jobs not running: no new rows are written. The list shows what is already stored, or the empty state that names the `trace-analytics` job (`Deployments.jsx`). The API has no signal that the job is stopped.
- PostgreSQL fails: the handlers answer through `internalError`.
- A malformed `summary` leaves the KPIs at zero instead of failing (`applySummary`).
- Spans without `service.version` never produce a deployment (filter in `DeployRegression.java`).
- Flink restart behavior of the tracker state beyond the upsert design: not verified.

## Maturity

Score: 3 of 5 (docs/maturity.md, 2026-11-23).

What works: 1.0.0 to 1.1.0 was detected from spans the testers sent; error rates were exact (0.9 % and 20.3 % for 1 % and 20 % sent).
What is left:
- Latency quantiles are coarse (p50 175 ms for spans of 120 to 140 ms, about 35 % off).
- The verdict needs at least 5 minutes of the new version and was not observed in the campaign.
- Seen in code: no dedicated e2e suite; the checks live in `e2e/suites/apm`.
- Seen in code: hard limits. 100 operations per service (the rest is counted in `ops_overflow` and not compared), 2000 services per tenant, 500 deployments per list.
- Seen in code: no stale or "pipeline not running" state in the API.

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: the handlers are methods of `api.Server` in `apps/services/internal/api` and reuse `parseRange` and the environment helpers of the APM files. The writer is a part of the shared Flink job `trace-analytics` (also service graph, SLO indicators, failure patterns). The tables are named in the shared retention list and in the account deletion list (`apps/services/internal/store/deletion.go`).

## Decisions worth knowing

- A deployment is a new `service.version`; canary traffic (concurrent) and history (baseline) are never mixed when judging (`apps/flink-jobs/src/main/java/io/nochaos/oop/stream/deploy/Verdicts.java`, D35 in `docs/decisions.md`).
- p50 and p95 are judged separately, so a tail-only regression is a regression (`Verdicts.java`).
- Regression wins over improvement for the deployment verdict: one operation getting worse matters more (`Verdicts.java`).
- The module ships off and is opened by a flag rule; it fails closed when flagd is unreachable (`apps/services/internal/features/features.go`).
- The load generator sends an hourly checkout canary and a catalog deploy every 3 hours to exercise this module (D37 in `docs/decisions.md`).
