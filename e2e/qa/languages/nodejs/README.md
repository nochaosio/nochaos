# JavaScript (Node.js): instrumentation sending to nochaos (desk test)

**Goal:** prove that a real HTTP app in JavaScript (Node.js) reaches nochaos with traces, metrics and logs, that the platform numbers match exactly what was sent, and record whether the logs carry `trace_id`/`span_id` (the basis for the future logs↔traces correlation).

**Preconditions:** Docker; account `boutique-k8s` (Business plan) with the `qa-langs` environment and a key created by the campaign (`../lib/key.mjs up`, revoked at the end of `../run-all.sh`); credentials read at run time from `results/preprod/accounts.json` (no secret in this folder). OTLP/HTTP endpoint from `/api/me` (`https://ingest.nochaos.io`), variables identical to the Get started ones (HTTP tab).

**App contract** (port 8080, Docker network `qa-langs-net`):

| Endpoint | Does | Log |
| --- | --- | --- |
| `GET /work?i=N` | calls the HTTP downstream `qa-langs-downstream` (nginx without instrumentation) and, when the language has a ready-made Redis instrumentation, `INCR` on `qa-langs-redis`; 200 | INFO `qa-work ok i=N` |
| `GET /error?i=N` | throws an exception `qa boom ... i=N`; 500 | ERROR `qa-work failed i=N` |

**Steps:** `./run.sh` (or `../run-all.sh nodejs`): builds the image, starts the app, waits for the port (TCP only, without creating a span), sends the requests from inside the network with `curl`, waits for the flush, stops the container with SIGTERM (final flush) and runs `../lib/verify.mjs`, which queries the platform API and takes the cropped screenshots.

## auto: Auto-instrumentation (zero-code)

**Instrumentation method:** Express 5 + `fetch` (undici) + node-redis 6 + pino 10, with no OpenTelemetry code. Process started with `node --require @opentelemetry/auto-instrumentations-node/register app.js` (0.82.0). pino logs go over OTLP through the pino instrumentation (`OTEL_LOGS_EXPORTER=otlp`).

**Files:** [`auto/app.js`](auto/app.js), [`auto/package.json`](auto/package.json), [`auto/Dockerfile`](auto/Dockerfile)

**Input:** 20 `GET /work` + 5 `GET /error` = 25 requests, 25 log lines with the `qa-work` marker. Service `ql-nodejs-auto-f3`, environment `qa-langs`, run at 2026-11-05 22:56:31 UTC.

**Expected:** in APM 25 requests (SERVER spans) with 5 errors; 25 traces in search, 5 with an error; the `/work` trace with the downstream CLIENT span; one error group with 5 occurrences; metric series with `service_name`; 25 log lines, all with `trace_id` and `span_id` that open the trace.

**Actual** (platform API):

| Check | Result | Detail |
| --- | --- | --- |
| APM: requests (SERVER spans) = sent | ok | 25 of 25 |
| APM: errors = sent | ok | 5 of 5 |
| Traces: search finds all | ok | 25 of 25 (GET /work\|/error); +1 trace(s) outside the requests: redis-connect |
| Traces: error filter | ok | 5 of 5 (GET /error) |
| Trace /work: SERVER span + downstream call (CLIENT) | ok | client:redis-INCR, client:GET, server:GET /work, internal:request handler - /work, internal:request handler - /work, internal:middleware - patched |
| Errors: exception group with the occurrences | ok | Error "GET /error" x5, Error "qa boom node i=<n>" x5 |
| Errors: a single group per failure (no duplicate) | **failed** | 2 group(s) for GET /error |
| Metrics: series with the service's service_name | ok | http_client_request_duration_seconds_bucket, http_client_request_duration_seconds_count, http_client_request_duration_seconds_sum, http_server_request_duration_seconds_bucket, http_server_request_duration_seconds_count, http_server_request_duration_seconds_sum, nodejs_eventloop_delay_max_seconds, no |
| Logs: "qa-work" lines = requests | ok | 25 of 25 |
| Logs: trace_id/span_id on every line | ok | 25/25 with trace_id, 25 with span_id |
| Logs→Trace: the log trace_id opens the trace | ok | 9db1f3f2fc4929f0b749f5f3c655091a HTTP 200 |

- RED: 25 req, 5 errors, rate 20%, p50 1.08 ms, p95 2.77 ms
- spans of trace `9db1f3f2fc4929f0b749f5f3c655091a`: client `redis-INCR`, client `GET`, server `GET /work`, internal `request handler - /work`, internal `request handler - /work`, internal `middleware - patched`
- metrics: `http_client_request_duration_seconds_bucket`, `http_client_request_duration_seconds_count`, `http_client_request_duration_seconds_sum`, `http_server_request_duration_seconds_bucket`, `http_server_request_duration_seconds_count`, `http_server_request_duration_seconds_sum`, `nodejs_eventloop_delay_max_seconds`, `nodejs_eventloop_delay_mean_seconds`, `nodejs_eventloop_delay_min_seconds`, `nodejs_eventloop_delay_p50_seconds`, `nodejs_eventloop_delay_p90_seconds`, `nodejs_eventloop_delay_p99_seconds`, `nodejs_eventloop_delay_stddev_seconds`, `nodejs_eventloop_time_seconds_total`, `nodejs_eventloop_utilization_ratio`, `oop_red_calls_total`, `oop_red_duration_milliseconds_bucket`, `oop_red_duration_milliseconds_count`, `oop_red_duration_milliseconds_sum`, `v8js_gc_duration_seconds_bucket`, `v8js_gc_duration_seconds_count`, `v8js_gc_duration_seconds_sum`, `v8js_memory_heap_space_available_size_bytes`, `v8js_memory_heap_space_physical_size_bytes`, `v8js_memory_heap_space_size_bytes`, `v8js_memory_heap_used_bytes`, `v8js_resource_active`
- logs: 25 lines, 25 with trace_id, 25 with span_id, severities error/info
- error groups: Error "GET /error" (GET /error) x5; Error "qa boom node i=<n>" (request handler - /error) x5

**Verdict: PASSED WITH NOTES** (traces PASS, metrics PASS, logs PASS, log↔trace PASS, error group PASSED WITH NOTES)

**Evidence:**

Service row in APM > Services (environment qa-langs, 15 min):

![01-service-apm.png](results/auto/01-service-apm.png)

Waterfall of a `GET /work` trace (SERVER + downstream CLIENT + Redis when present):

![02-trace-work.png](results/auto/02-trace-work.png)

Error group of the exception thrown in `/error`:

![03-error-group.png](results/auto/03-error-group.png)

Logs > "Logs for this trace" (`trace_id:=` query opened from the trace):

![04-trace-logs.png](results/auto/04-trace-logs.png)

Outputs: [result.json](results/auto/result.json), [verify.log](results/auto/verify.log), [traffic.txt](results/auto/traffic.txt), [app.log](results/auto/app.log)

## Notes

- pino + pino instrumentation: logs with `trace_id`/`span_id` on 100% of the lines (severity in lowercase: `info`/`error`).
- The node-redis connection produces a `redis-connect` trace outside the requests (expected).
- **Duplicated error group** (FINDINGS D2): the exception lands on the Express INTERNAL span (`request handler - /error`) and the platform opens a second group `Error "GET /error"` for the SERVER status.
