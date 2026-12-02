# TypeScript: instrumentation sending to nochaos (desk test)

**Goal:** prove that a real HTTP app in TypeScript reaches nochaos with traces, metrics and logs, that the platform numbers match exactly what was sent, and record whether the logs carry `trace_id`/`span_id` (the basis for the future logs↔traces correlation).

**Preconditions:** Docker; account `boutique-k8s` (Business plan) with the `qa-langs` environment and a key created by the campaign (`../lib/key.mjs up`, revoked at the end of `../run-all.sh`); credentials read at run time from `results/preprod/accounts.json` (no secret in this folder). OTLP/HTTP endpoint from `/api/me` (`https://ingest.nochaos.io`), variables identical to the Get started ones (HTTP tab).

**App contract** (port 8080, Docker network `qa-langs-net`):

| Endpoint | Does | Log |
| --- | --- | --- |
| `GET /work?i=N` | calls the HTTP downstream `qa-langs-downstream` (nginx without instrumentation) and, when the language has a ready-made Redis instrumentation, `INCR` on `qa-langs-redis`; 200 | INFO `qa-work ok i=N` |
| `GET /error?i=N` | throws an exception `qa boom ... i=N`; 500 | ERROR `qa-work failed i=N` |

**Steps:** `./run.sh` (or `../run-all.sh typescript`): builds the image, starts the app, waits for the port (TCP only, without creating a span), sends the requests from inside the network with `curl`, waits for the flush, stops the container with SIGTERM (final flush) and runs `../lib/verify.mjs`, which queries the platform API and takes the cropped screenshots.

## manual: SDK configured in code (NodeSDK) + manual spans

**Instrumentation method:** Express 5 compiled with `tsc` 5.9. `tracing.ts` sets up `NodeSDK` 0.301 / SDK 3.1 with OTLP proto exporters (traces, metrics, logs) and only the chosen instrumentations (http, undici, express, winston). The handler creates the INTERNAL span `qa.process` and increments `qa.requests` by hand.

**Files:** [`manual/tracing.ts`](manual/tracing.ts), [`manual/app.ts`](manual/app.ts), [`manual/package.json`](manual/package.json), [`manual/Dockerfile`](manual/Dockerfile)

**Input:** 20 `GET /work` + 5 `GET /error` = 25 requests, 25 log lines with the `qa-work` marker. Service `ql-typescript-manual-f3`, environment `qa-langs`, run at 2026-11-05 22:58:25 UTC.

**Expected:** in APM 25 requests (SERVER spans) with 5 errors; 25 traces in search, 5 with an error; the `/work` trace with the downstream CLIENT span; one error group with 5 occurrences; metric series with `service_name`; 25 log lines, all with `trace_id` and `span_id` that open the trace.

**Actual** (platform API):

| Check | Result | Detail |
| --- | --- | --- |
| APM: requests (SERVER spans) = sent | ok | 25 of 25 |
| APM: errors = sent | ok | 5 of 5 |
| Traces: search finds all | ok | 25 of 25 (GET /work\|/error) |
| Traces: error filter | ok | 5 of 5 (GET /error) |
| Trace /work: SERVER span + downstream call (CLIENT) | ok | server:GET /work, internal:request handler - /work, client:GET, internal:qa.process |
| Errors: exception group with the occurrences | ok | Error "GET /error" x5, Error "qa boom typescript i=<n>" x5 |
| Errors: a single group per failure (no duplicate) | **failed** | 2 group(s) for GET /error |
| Metrics: series with the service's service_name | ok | http_client_request_duration_seconds_bucket, http_client_request_duration_seconds_count, http_client_request_duration_seconds_sum, http_server_request_duration_seconds_bucket, http_server_request_duration_seconds_count, http_server_request_duration_seconds_sum, oop_red_calls_total, oop_red_duration_ |
| Logs: "qa-work" lines = requests | ok | 25 of 25 |
| Logs: trace_id/span_id on every line | ok | 25/25 with trace_id, 25 with span_id |
| Logs→Trace: the log trace_id opens the trace | ok | a498ebc7ad49b532774e30fd27d34bfb HTTP 200 |

- RED: 25 req, 5 errors, rate 20%, p50 1.14 ms, p95 2.54 ms
- spans of trace `a498ebc7ad49b532774e30fd27d34bfb`: server `GET /work`, internal `request handler - /work`, client `GET`, internal `qa.process`
- metrics: `http_client_request_duration_seconds_bucket`, `http_client_request_duration_seconds_count`, `http_client_request_duration_seconds_sum`, `http_server_request_duration_seconds_bucket`, `http_server_request_duration_seconds_count`, `http_server_request_duration_seconds_sum`, `oop_red_calls_total`, `oop_red_duration_milliseconds_bucket`, `oop_red_duration_milliseconds_count`, `oop_red_duration_milliseconds_sum`, `qa_requests_total`
- logs: 25 lines, 25 with trace_id, 25 with span_id, severities error/info
- error groups: Error "GET /error" (GET /error) x5; Error "qa boom typescript i=<n>" (request handler - /error) x5

**Verdict: PASSED WITH NOTES** (traces PASS, metrics PASS, logs PASS, log↔trace PASS, error group PASSED WITH NOTES)

**Evidence:**

Service row in APM > Services (environment qa-langs, 15 min):

![01-service-apm.png](results/manual/01-service-apm.png)

Waterfall of a `GET /work` trace (SERVER + downstream CLIENT + Redis when present):

![02-trace-work.png](results/manual/02-trace-work.png)

Error group of the exception thrown in `/error`:

![03-error-group.png](results/manual/03-error-group.png)

Logs > "Logs for this trace" (`trace_id:=` query opened from the trace):

![04-trace-logs.png](results/manual/04-trace-logs.png)

Outputs: [result.json](results/manual/result.json), [verify.log](results/manual/verify.log), [traffic.txt](results/manual/traffic.txt), [app.log](results/manual/app.log)

## Notes

- winston + `@opentelemetry/instrumentation-winston` with `@opentelemetry/winston-transport`: logs with `trace_id`/`span_id` on 100% of the lines.
- JS SDK 3.x broke the 2.x API: `metricReader` became `metricReaders: [...]` and `BatchLogRecordProcessor` takes `{ exporter }` (the build failed until this was fixed).
- Same duplicated error group as Node.js (FINDINGS D2).
