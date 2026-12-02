# Python: instrumentation sending to nochaos (desk test)

**Goal:** prove that a real HTTP app in Python reaches nochaos with traces, metrics and logs, that the platform numbers match exactly what was sent, and record whether the logs carry `trace_id`/`span_id` (the basis for the future logs↔traces correlation).

**Preconditions:** Docker; account `boutique-k8s` (Business plan) with the `qa-langs` environment and a key created by the campaign (`../lib/key.mjs up`, revoked at the end of `../run-all.sh`); credentials read at run time from `results/preprod/accounts.json` (no secret in this folder). OTLP/HTTP endpoint from `/api/me` (`https://ingest.nochaos.io`), variables identical to the Get started ones (HTTP tab).

**App contract** (port 8080, Docker network `qa-langs-net`):

| Endpoint | Does | Log |
| --- | --- | --- |
| `GET /work?i=N` | calls the HTTP downstream `qa-langs-downstream` (nginx without instrumentation) and, when the language has a ready-made Redis instrumentation, `INCR` on `qa-langs-redis`; 200 | INFO `qa-work ok i=N` |
| `GET /error?i=N` | throws an exception `qa boom ... i=N`; 500 | ERROR `qa-work failed i=N` |

**Steps:** `./run.sh` (or `../run-all.sh python`): builds the image, starts the app, waits for the port (TCP only, without creating a span), sends the requests from inside the network with `curl`, waits for the flush, stops the container with SIGTERM (final flush) and runs `../lib/verify.mjs`, which queries the platform API and takes the cropped screenshots.

## auto: Auto-instrumentation (zero-code)

**Instrumentation method:** Flask 3.1 + requests + redis-py without a single line of OpenTelemetry. `opentelemetry-distro 0.59b0` + `opentelemetry-bootstrap -a install`, and the process starts with `opentelemetry-instrument python app.py`. Logs from the `logging` module are exported with `OTEL_PYTHON_LOGGING_AUTO_INSTRUMENTATION_ENABLED=true` and `OTEL_LOGS_EXPORTER=otlp`.

**Files:** [`auto/app.py`](auto/app.py), [`auto/Dockerfile`](auto/Dockerfile)

**Input:** 20 `GET /work` + 5 `GET /error` = 25 requests, 25 log lines with the `qa-work` marker. Service `ql-python-auto-f3`, environment `qa-langs`, run at 2026-11-05 22:51:27 UTC.

**Expected:** in APM 25 requests (SERVER spans) with 5 errors; 25 traces in search, 5 with an error; the `/work` trace with the downstream CLIENT span; one error group with 5 occurrences; metric series with `service_name`; 25 log lines, all with `trace_id` and `span_id` that open the trace.

**Actual** (platform API):

| Check | Result | Detail |
| --- | --- | --- |
| APM: requests (SERVER spans) = sent | ok | 25 of 25 |
| APM: errors = sent | ok | 5 of 5 |
| Traces: search finds all | ok | 25 of 25 (GET /work\|/error) |
| Traces: error filter | ok | 5 of 5 (GET /error) |
| Trace /work: SERVER span + downstream call (CLIENT) | ok | client:GET, server:GET /work, client:INCRBY |
| Errors: exception group with the occurrences | ok | RuntimeError "qa boom python i=<n>" x5 |
| Errors: a single group per failure (no duplicate) | ok | 1 group(s) for GET /error |
| Metrics: series with the service's service_name | ok | http_client_duration_milliseconds_bucket, http_client_duration_milliseconds_count, http_client_duration_milliseconds_sum, http_server_active_requests, http_server_duration_milliseconds_bucket, http_server_duration_milliseconds_count, http_server_duration_milliseconds_sum, oop_red_calls_total |
| Logs: "qa-work" lines = requests | ok | 25 of 25 |
| Logs: trace_id/span_id on every line | ok | 25/25 with trace_id, 25 with span_id |
| Logs→Trace: the log trace_id opens the trace | ok | 19e8f2ade7bd4f255cc4ebcaa341b9e8 HTTP 200 |

- RED: 25 req, 5 errors, rate 20%, p50 1.18 ms, p95 2.14 ms
- spans of trace `19e8f2ade7bd4f255cc4ebcaa341b9e8`: client `GET`, server `GET /work`, client `INCRBY`
- metrics: `http_client_duration_milliseconds_bucket`, `http_client_duration_milliseconds_count`, `http_client_duration_milliseconds_sum`, `http_server_active_requests`, `http_server_duration_milliseconds_bucket`, `http_server_duration_milliseconds_count`, `http_server_duration_milliseconds_sum`, `oop_red_calls_total`, `oop_red_duration_milliseconds_bucket`, `oop_red_duration_milliseconds_count`, `oop_red_duration_milliseconds_sum`
- logs: 25 lines, 25 with trace_id, 25 with span_id, severities ERROR/INFO
- error groups: RuntimeError "qa boom python i=<n>" (GET /error) x5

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

## manual: Manual SDK

**Instrumentation method:** Standard library `http.server`. TracerProvider, MeterProvider and LoggerProvider set up in code (SDK 1.38, OTLP/HTTP exporters), SERVER span with the W3C context extracted from the headers, CLIENT span with `propagate.inject` on `requests`, manual `qa.requests` counter and `qa.request.duration` histogram, `LoggingHandler` on the root logger.

**Files:** [`manual/app.py`](manual/app.py), [`manual/Dockerfile`](manual/Dockerfile)

**Input:** 20 `GET /work` + 5 `GET /error` = 25 requests, 25 log lines with the `qa-work` marker. Service `ql-python-manual-f3`, environment `qa-langs`, run at 2026-11-05 22:52:24 UTC.

**Expected:** in APM 25 requests (SERVER spans) with 5 errors; 25 traces in search, 5 with an error; the `/work` trace with the downstream CLIENT span; one error group with 5 occurrences; metric series with `service_name`; 25 log lines, all with `trace_id` and `span_id` that open the trace.

**Actual** (platform API):

| Check | Result | Detail |
| --- | --- | --- |
| APM: requests (SERVER spans) = sent | ok | 25 of 25 |
| APM: errors = sent | ok | 5 of 5 |
| Traces: search finds all | ok | 25 of 25 (GET /work\|/error) |
| Traces: error filter | ok | 5 of 5 (GET /error) |
| Trace /work: SERVER span + downstream call (CLIENT) | ok | client:GET, server:GET /work |
| Errors: exception group with the occurrences | ok | RuntimeError "qa boom python-manual i=<n>" x5 |
| Errors: a single group per failure (no duplicate) | ok | 1 group(s) for GET /error |
| Metrics: series with the service's service_name | ok | oop_red_calls_total, oop_red_duration_milliseconds_bucket, oop_red_duration_milliseconds_count, oop_red_duration_milliseconds_sum, qa_request_duration_milliseconds_bucket, qa_request_duration_milliseconds_count, qa_request_duration_milliseconds_sum, qa_requests_total |
| Logs: "qa-work" lines = requests | ok | 25 of 25 |
| Logs: trace_id/span_id on every line | ok | 25/25 with trace_id, 25 with span_id |
| Logs→Trace: the log trace_id opens the trace | ok | df27262d03f0c5f3eb7656b979c431f6 HTTP 200 |

- RED: 25 req, 5 errors, rate 20%, p50 0.70 ms, p95 1.27 ms
- spans of trace `df27262d03f0c5f3eb7656b979c431f6`: client `GET`, server `GET /work`
- metrics: `oop_red_calls_total`, `oop_red_duration_milliseconds_bucket`, `oop_red_duration_milliseconds_count`, `oop_red_duration_milliseconds_sum`, `qa_request_duration_milliseconds_bucket`, `qa_request_duration_milliseconds_count`, `qa_request_duration_milliseconds_sum`, `qa_requests_total`
- logs: 25 lines, 25 with trace_id, 25 with span_id, severities ERROR/INFO
- error groups: RuntimeError "qa boom python-manual i=<n>" (GET /error) x5

**Verdict: PASS** (traces PASS, metrics PASS, logs PASS, log↔trace PASS, error group PASS)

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

## collector-gateway: App → OpenTelemetry Collector (gateway) → nochaos

**Instrumentation method:** The same image as the auto case, but exporting OTLP/HTTP **without a key** to `ql-gateway:4318`. The gateway (`otel/opentelemetry-collector-contrib:0.139.0`) uses the Get started config (`/setup?method=collector`, classic `otlphttp` names) and is the one that holds the key.

**Files:** [`collector-gateway/gateway.yaml`](collector-gateway/gateway.yaml), [`run-gateway.sh`](run-gateway.sh)

**Input:** 20 `GET /work` + 5 `GET /error` = 25 requests, 25 log lines with the `qa-work` marker. Service `ql-python-collector-gateway-f3`, environment `qa-langs`, run at 2026-11-05 22:54:59 UTC.

**Expected:** in APM 25 requests (SERVER spans) with 5 errors; 25 traces in search, 5 with an error; the `/work` trace with the downstream CLIENT span; one error group with 5 occurrences; metric series with `service_name`; 25 log lines, all with `trace_id` and `span_id` that open the trace.

**Actual** (platform API):

| Check | Result | Detail |
| --- | --- | --- |
| APM: requests (SERVER spans) = sent | ok | 25 of 25 |
| APM: errors = sent | ok | 5 of 5 |
| Traces: search finds all | ok | 25 of 25 (GET /work\|/error) |
| Traces: error filter | ok | 5 of 5 (GET /error) |
| Trace /work: SERVER span + downstream call (CLIENT) | ok | client:GET, server:GET /work, client:INCRBY |
| Errors: exception group with the occurrences | ok | RuntimeError "qa boom python i=<n>" x5 |
| Errors: a single group per failure (no duplicate) | ok | 1 group(s) for GET /error |
| Metrics: series with the service's service_name | ok | http_client_duration_milliseconds_bucket, http_client_duration_milliseconds_count, http_client_duration_milliseconds_sum, http_server_active_requests, http_server_duration_milliseconds_bucket, http_server_duration_milliseconds_count, http_server_duration_milliseconds_sum, oop_red_calls_total |
| Logs: "qa-work" lines = requests | ok | 25 of 25 |
| Logs: trace_id/span_id on every line | ok | 25/25 with trace_id, 25 with span_id |
| Logs→Trace: the log trace_id opens the trace | ok | 506bc0281f77587150cc46e7f97f010b HTTP 200 |

- RED: 25 req, 5 errors, rate 20%, p50 1.16 ms, p95 1.96 ms
- spans of trace `506bc0281f77587150cc46e7f97f010b`: client `GET`, server `GET /work`, client `INCRBY`
- metrics: `http_client_duration_milliseconds_bucket`, `http_client_duration_milliseconds_count`, `http_client_duration_milliseconds_sum`, `http_server_active_requests`, `http_server_duration_milliseconds_bucket`, `http_server_duration_milliseconds_count`, `http_server_duration_milliseconds_sum`, `oop_red_calls_total`, `oop_red_duration_milliseconds_bucket`, `oop_red_duration_milliseconds_count`, `oop_red_duration_milliseconds_sum`
- logs: 25 lines, 25 with trace_id, 25 with span_id, severities ERROR/INFO
- error groups: RuntimeError "qa boom python i=<n>" (GET /error) x5

**Verdict: PASS** (traces PASS, metrics PASS, logs PASS, log↔trace PASS, error group PASS)

**Evidence:**

Service row in APM > Services (environment qa-langs, 15 min):

![01-service-apm.png](results/collector-gateway/01-service-apm.png)

Waterfall of a `GET /work` trace (SERVER + downstream CLIENT + Redis when present):

![02-trace-work.png](results/collector-gateway/02-trace-work.png)

Error group of the exception thrown in `/error`:

![03-error-group.png](results/collector-gateway/03-error-group.png)

Logs > "Logs for this trace" (`trace_id:=` query opened from the trace):

![04-trace-logs.png](results/collector-gateway/04-trace-logs.png)

Outputs: [result.json](results/collector-gateway/result.json), [verify.log](results/collector-gateway/verify.log), [traffic.txt](results/collector-gateway/traffic.txt), [app.log](results/collector-gateway/app.log)

## Notes

- All three paths (auto, manual, gateway) deliver logs with `trace_id`/`span_id` on 100% of the lines.
- The auto-instrumentation still emits HTTP metrics with the old semantic conventions (`http_server_duration_milliseconds`); the manual SDK only emits what the code creates (`qa_requests_total`, `qa_request_duration_milliseconds`), and the platform adds the `oop_red_*` series derived from spans.
- Python auto logs carry duplicated `otelTraceID`/`otelSpanID` attributes (FINDINGS D5).
- On the gateway path the app has no key; the count was exact all the same.
