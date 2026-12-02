---
title: "Anomalies"
description: "Every service judged without rules for unusual throughput, error rate, latency, silence or telemetry volume."
order: 2
---

The user sees which services behave unusually without writing any rule. For every service the module judges throughput, error rate and p95 latency of the last 15 minutes against the previous 24 hours, and flags services whose telemetry stopped or spiked in volume.

## At a glance

| | |
|---|---|
| Module id and flag | `anomalies`, `module.anomalies`, off by default (`offByDefault` in `apps/services/internal/features/features.go`; the manifest has no flag block) |
| Menu | Respond: Anomalies (`/anomalies`) |
| Portal | `apps/portal/src/pages/Anomalies.jsx`, helpers in `apps/portal/src/lib/gaps.js` (shared with other modules) |
| API | 1 route: `GET /api/anomalies` |
| Backend code | `apps/services/internal/api/gap_anomalies.go`, `apps/services/internal/api/anomalies_volume.go`, `apps/services/internal/anomaly` |
| Processes | `apps/services/cmd/api` |
| Background jobs | none. Everything is computed when the page asks |
| Stream jobs (Flink) | none |
| Storage | No PostgreSQL table. Reads the tenant's VictoriaMetrics (RED series `oop_red_calls_total`, `oop_red_duration_milliseconds`) and VictoriaLogs (log counts per service) |
| Open-source tools | VictoriaMetrics, VictoriaLogs |
| Needs modules | `apm` (`alsoNeeds` in `apps/services/internal/api/auth_modules.go`) |
| Tests | 3 Go test files and 1 portal test file (two of them shared with other modules); no e2e suite under `e2e/suites`; browser check in `tests/gaps-ui.mjs` |

## Write path

```mermaid
flowchart LR
  app["Instrumented services"] --> pipeline["Pipeline collector with spanmetrics"]
  pipeline --> router["tenant-router"]
  router --> vm[("Tenant VictoriaMetrics")]
  router --> vl[("Tenant VictoriaLogs")]
```

- The module writes nothing. It reads data other parts of the platform already store.
- RED series come from the `spanmetrics` connector of the pipeline collector (`dev/config/pipeline.yaml`: `oop_red_calls_total`, `oop_red_duration_milliseconds_*`), flushed every 60 s and written to the tenant's VictoriaMetrics by `tenant-router` (`docs/architecture.md`, "Consume layer and RED").
- Log records reach the tenant's VictoriaLogs through the same router.

## Read path

```mermaid
flowchart LR
  page["Anomalies.jsx"] --> api["GET /api/anomalies"]
  api --> gate["Module gate: anomalies and apm"]
  gate --> limit["limitQueries (heavy route)"]
  limit --> red["runAll: 3 range queries, 24 h, step 5 min"]
  red --> vm[("VictoriaMetrics")]
  limit --> vol["telemetryVolume"]
  vol --> vm
  vol --> vl[("VictoriaLogs")]
  red --> detect["anomaly.Detect"]
  vol --> judge["judgeVolume"]
```

- `anomaliesList` (`gap_anomalies.go`) builds three MetricsQL range queries with `redq` (rate, error ratio, p95 by service) over 24 h at a 5 minute step and runs them with `Server.runAll`.
- `judgeAnomalies` feeds each series to `anomaly.Detect` (`internal/anomaly/anomaly.go`): the mean of the last 3 points against the median and MAD of the earlier ones. A series with fewer than 12 baseline points is counted as `learning` and not judged.
- A signal is anomalous only when the score passes the sensitivity threshold (low 5, default 3.5, high 2.5) and the change also passes a minimum absolute and relative size per signal (`anomalySignals`).
- `telemetryVolume` (`anomalies_volume.go`) counts spans (VictoriaMetrics) and log records (VictoriaLogs) per service in three windows. `judgeVolume` flags `stopped` (traffic in the hour before, nothing in the last 15 minutes) and `spike` (5 times the day's mean per minute or more, above 10 records a minute).
- The answer holds only anomalous rows unless `all=1`, plus counters (`services`, `signals`, `learning`), and each row carries the last 6 hours of points for the chart.

## Data

- Nothing is stored. No verdict history exists: the result is valid for the moment of the request (`evaluated_at`).
- Series read: `oop_red_calls_total` and `oop_red_duration_milliseconds` with labels `service_name`, `span_kind`, `status_code`, `deployment_environment_name`.
- Log query: `stats by (service.name) count()` with an optional environment filter, up to 5000 rows per window.
- Fixed in code: baseline 24 h, step 5 minutes, recent window 15 minutes, minimum history of 1 hour before a volume spike is judged.

## When something is down

- If the metrics backend fails on the RED queries, the route answers 502 with "metrics backend:" and the backend's error.
- If the volume queries fail (metrics or logs), the RED rows are still returned and `volume_error` carries the message. A store that is down is never read as "every service stopped" (comment in `anomalies_volume.go`).
- Throughput gaps are filled with zero only from the first point of a service, so a new service or a young store is not flagged as a spike.
- With the `apm` module off the route answers as a module that is off (`alsoNeeds`).
- The route is registered with `rt.heavy`, so it is capped in concurrency by `limitQueries` (`apps/services/internal/api/routes.go`).

## Maturity

Score: 3 of 5.

What works: verdicts are correct after about 75 minutes of data.
What is left:
- No alert from an anomaly. `docs/gaps.md` names the next step: an alert kind `anomaly` in `cmd/alerter`.
- The baseline is the last 24 h only; no weekly seasonality (`docs/gaps.md`).
- Nothing is persisted: no history of past anomalies and no background detection. Seen in code.
- No dedicated e2e suite. Seen in code.

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: `internal/anomaly` is self-contained (no platform imports), but the handlers are methods of `api.Server` and use `runAll` (`telemetry_red.go`), `logsSelect` (`telemetry_correlate.go`), the environment filter helpers and `redq`. The module reads the APM module's RED series directly instead of through a query API.

## Decisions worth knowing

- The baseline is robust: median and MAD (scaled by 1.4826), so spikes inside the baseline do not widen it (`apps/services/internal/anomaly/anomaly.go`).
- A score alone is not enough: a signal must also move by a minimum that matters for its kind (`anomaly.Rules`, same file).
- Volume findings use counts, not a model: the same numbers a user can check in the explorers (`apps/services/internal/api/anomalies_volume.go`).
- The day's mean is computed over the time the service existed, not 24 h, so a service born 3 hours ago is not flagged (`anomalies_volume.go`).
