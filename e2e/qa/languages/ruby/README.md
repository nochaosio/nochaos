# Ruby: instrumentation sending to nochaos (desk test)

**Goal:** prove that a real HTTP app in Ruby reaches nochaos with traces, metrics and logs, that the platform numbers match exactly what was sent, and record whether the logs carry `trace_id`/`span_id` (the basis for the future logs↔traces correlation).

**Preconditions:** Docker; account `boutique-k8s` (Business plan) with the `qa-langs` environment and a key created by the campaign (`../lib/key.mjs up`, revoked at the end of `../run-all.sh`); credentials read at run time from `results/preprod/accounts.json` (no secret in this folder). OTLP/HTTP endpoint from `/api/me` (`https://ingest.nochaos.io`), variables identical to the Get started ones (HTTP tab).

**App contract** (port 8080, Docker network `qa-langs-net`):

| Endpoint | Does | Log |
| --- | --- | --- |
| `GET /work?i=N` | calls the HTTP downstream `qa-langs-downstream` (nginx without instrumentation) and, when the language has a ready-made Redis instrumentation, `INCR` on `qa-langs-redis`; 200 | INFO `qa-work ok i=N` |
| `GET /error?i=N` | throws an exception `qa boom ... i=N`; 500 | ERROR `qa-work failed i=N` |

**Steps:** `./run.sh` (or `../run-all.sh ruby`): builds the image, starts the app, waits for the port (TCP only, without creating a span), sends the requests from inside the network with `curl`, waits for the flush, stops the container with SIGTERM (final flush) and runs `../lib/verify.mjs`, which queries the platform API and takes the cropped screenshots.

## auto: instrumentation-all (`use_all`)

**Instrumentation method:** Sinatra 4 + Puma + Net::HTTP + redis-rb + Logger. The only configuration is `OpenTelemetry::SDK.configure(&:use_all)` (opentelemetry-instrumentation-all), with the logs and metrics gems (`opentelemetry-logs-sdk`, `opentelemetry-exporter-otlp-logs`, `opentelemetry-metrics-sdk`, `opentelemetry-exporter-otlp-metrics`). `host_authorization` opened up (Sinatra 4 rejects the container Host with 403).

**Files:** [`auto/app.rb`](auto/app.rb), [`auto/Gemfile`](auto/Gemfile), [`auto/Dockerfile`](auto/Dockerfile)

**Input:** 20 `GET /work` + 5 `GET /error` = 25 requests, 25 log lines with the `qa-work` marker. Service `ql-ruby-auto-f3`, environment `qa-langs`, run at 2026-11-05 23:09:26 UTC.

**Expected:** in APM 25 requests (SERVER spans) with 5 errors; 25 traces in search, 5 with an error; the `/work` trace with the downstream CLIENT span; one error group with 5 occurrences; metric series with `service_name`; 25 log lines, all with `trace_id` and `span_id` that open the trace.

**Actual** (platform API):

| Check | Result | Detail |
| --- | --- | --- |
| APM: requests (SERVER spans) = sent | ok | 25 of 25 |
| APM: errors = sent | ok | 5 of 5 |
| Traces: search finds all | ok | 25 of 25 (GET /work\|/error) |
| Traces: error filter | ok | 5 of 5 (GET /error) |
| Trace /work: SERVER span + downstream call (CLIENT) | ok | server:GET /work, internal:connect, client:GET, client:INCR |
| Errors: exception group with the occurrences | ok | RuntimeError "qa boom ruby i=<n>" x5 |
| Errors: a single group per failure (no duplicate) | ok | 1 group(s) for GET /error |
| Metrics: series with the service's service_name | ok | http_client_request_duration_seconds_bucket, http_client_request_duration_seconds_count, http_client_request_duration_seconds_sum, oop_red_calls_total, oop_red_duration_milliseconds_bucket, oop_red_duration_milliseconds_count, oop_red_duration_milliseconds_sum |
| Logs: "qa-work" lines = requests | ok | 25 of 25 |
| Logs: trace_id/span_id on every line | ok | 25/25 with trace_id, 25 with span_id |
| Logs→Trace: the log trace_id opens the trace | ok | 8e2c5a7eddab317a77dcef51ea93bf26 HTTP 200 |

- RED: 25 req, 5 errors, rate 20%, p50 0.88 ms, p95 1.80 ms
- spans of trace `8e2c5a7eddab317a77dcef51ea93bf26`: server `GET /work`, internal `connect`, client `GET`, client `INCR`
- metrics: `http_client_request_duration_seconds_bucket`, `http_client_request_duration_seconds_count`, `http_client_request_duration_seconds_sum`, `oop_red_calls_total`, `oop_red_duration_milliseconds_bucket`, `oop_red_duration_milliseconds_count`, `oop_red_duration_milliseconds_sum`
- logs: 25 lines, 25 with trace_id, 25 with span_id, severities ERROR/INFO
- error groups: RuntimeError "qa boom ruby i=<n>" (GET /error) x5

**Verdict: PASS** (traces PASS, metrics PASS, logs PASS, log↔trace PASS, error group PASS)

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

- **Without the `opentelemetry-instrumentation-logger` gem no log arrives** (run f1: 0 of 25, [verify-f1-without-logger-gem.log](results/verify-f1-without-logger-gem.log)); it is not part of `instrumentation-all` 0.100.0. With the gem, the Logger carries `trace_id`/`span_id`.
- Metrics: the Ruby instrumentations do not produce HTTP metrics; the series come from the `oop_red_*` metrics derived from spans.
