# Correlation between logs, traces and metrics

New feature (nochaos, branch `qa-correlation`): navigate from one
signal to another inside the portal, without leaving for Grafana.

| From → to | Where in the portal | How it links |
| --- | --- | --- |
| trace → logs | Trace, **Logs** tab; span panel, "N log lines from this span" button | the log's `trace_id` (OTLP field, or attribute `trace_id`, `traceId`, `traceID`, `trace.id`, upper or lower case) within the trace window ±2 min |
| log → trace / span | In the trace Logs tab, click the span on the line; in the service **Logs** tab, the trace button | the line's `span_id` (or `spanId`, `span.id`) and `trace_id` |
| trace → metrics | Trace, **Metrics** tab | RED of each service in the trace (server/consumer spans) 30 min on each side; the span duration compared with the endpoint's p50/p95/p99 at that moment (band `<p50`, `p50-p95`, `p95-p99`, `>p99`) |
| metrics → traces | Service, Requests / Errors / Latency charts: click a point | trace search with `start`/`end` (one chart step on each side); Errors filters errors only, Latency filters slower than that point's p95 |
| metrics → logs | Service, **Logs** tab | service logs in the interval, filters by level, text and "only with trace", coverage (% of lines with trace_id) |
| Grafana (Log explorer) → portal | derived field "Open in nochaos" on `trace_id` and `traceId` | link `/traces/<id>` in a new tab |

New API: `GET /api/traces/{id}/logs`, `GET /api/traces/{id}/metrics`,
`GET /api/red/services/{name}/logs`, and `start`/`end` on `GET /api/traces/search`.

**Prerequisite on the application side:** logs must carry the trace id.
SDKs with an OpenTelemetry log bridge (Java agent, Python `opentelemetry-instrument`
with `OTEL_PYTHON_LOGGING_AUTO_INSTRUMENTATION_ENABLED=true`, .NET, Node with
`@opentelemetry/instrumentation-pino`/`winston`) fill the OTLP field. JSON
loggers with MDC (logback, log4j2) write `traceId`/`spanId`. Without that, the trace
Logs tab shows how to fix it and the service Logs tab shows the low coverage.

## Desk test

**Goal:** prove that each navigation direction finds exactly the right lines,
spans and numbers, in the formats that real applications use.

**Preconditions:** account with APM and Logs (local: `alice`, Pro; production: `e2e-tests`, Pro).

**Input** (all with the `RUN_ID` in the service name):

| # | Data sent | Why |
| --- | --- | --- |
| C0 | 1 trace `GET /checkout`: web (server 900 ms, error) → api `POST /pay` (server 850 ms, error) → producer → worker (consumer 300 ms). 80 `POST /pay` requests from 20 to 99 ms in the previous 6 min | known distribution for the endpoint |
| C1 | 3 api lines with `traceId`/`spanId` in the OTLP record (INFO, WARN, ERROR) | SDK log bridge |
| C2 | 2 web lines with `traceId`/`spanId` attributes | logback/log4j MDC, pino |
| C3 | 1 worker line with `trace_id` in UPPERCASE and `span.id` | loggers that write uppercase |
| C4 | 4 web lines without a trace id | partial coverage |
| C5 | 1 line with the trace id but 10 min before the trace | outside the window |

**Expected and actual result:**

| # | Expected | Local (make dev, 2026-11-05) | Production |
| --- | --- | --- | --- |
| C1–C3 | trace Logs tab with exactly 6 lines, in time order; api 3, web 2, worker 1 per span | PASS | see `results/production` |
| C5 | the line from 10 min before does not show up | PASS | |
| C4 | web Logs tab: 6 lines, 2 with trace, coverage 33 %; "only with trace" filter = 2; ERROR filter on api = 1 | PASS | |
| C6 | Metrics tab: 3 services; `POST /pay` 850 ms above p99 (`>p99`); client/producer spans do not become an endpoint | PASS (p50 60 ms, p95 97 ms, p99 803 ms) | |
| C7 | search with `start`/`end` around the trace finds it; the earlier window does not; an inverted window gives 400 | PASS | |
| C8 | clicking the Requests chart opens the Traces tab with that point's window | PASS | |
| C9 | invalid id 400, nonexistent trace 404, no session 401, another account cannot see it (OTHER_LOGIN) | PASS | |
| C10 | Grafana logs datasource with a link to `/traces/<id>` on `trace_id` and `traceId` | PASS | |
| UI | tabs with no JavaScript error and no failed API call; clicking the line opens the span; the log link opens the trace | PASS | |

**Local verdict:** PASS, 48/48 checks (`results/local/correlation/report.json`).

**Evidence** (crops):

- `results/local/correlation/01-trace-logs-tab.png`: trace Logs tab, the 6 lines and the span of each
- `02-span-panel-logs-button.png`: span panel with "3 log lines from this span"
- `03-trace-metrics-api.png`: Metrics tab, `POST /pay` 850 ms marked `>p99`
- `04-service-logs-coverage.png`: trace id coverage of the service logs
- `05-service-logs-rows.png`: service logs with the link to the trace
- `06-chart-click-trace-window.png`: trace search opened by clicking the chart, with the window

## How to run

```
# local (make dev in the platform repo)
OOP_URL=http://localhost:18080 OOP_LOGIN=alice OOP_PASSWORD=alice-password-123 \
  OUT_DIR=qa/correlation/results/local node qa/correlation/test.mjs
# production (account from .env.local); OTHER_LOGIN/OTHER_PASSWORD enables the isolation test
OUT_DIR=qa/correlation/results/production node qa/correlation/test.mjs
```

## Known limits (documented, not defects)

- Lines more than 2 min away from the trace are not included (app clock far
  off, or the log written much later). The search is limited to the window so it does not
  scan every log in the tenant.
- Exemplars (trace id inside a histogram point) do not exist:
  VictoriaMetrics does not store them. The metric → trace link is by service,
  endpoint and moment, which is what clicking the chart does.
- Up to 500 lines per trace and 8 services in the Metrics tab.
