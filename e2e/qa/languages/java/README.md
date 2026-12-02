# Java: instrumentation sending to nochaos (desk test)

**Goal:** prove that a real HTTP app in Java reaches nochaos with traces, metrics and logs, that the platform numbers match exactly what was sent, and record whether the logs carry `trace_id`/`span_id` (the basis for the future logs↔traces correlation).

**Preconditions:** Docker; account `boutique-k8s` (Business plan) with the `qa-langs` environment and a key created by the campaign (`../lib/key.mjs up`, revoked at the end of `../run-all.sh`); credentials read at run time from `results/preprod/accounts.json` (no secret in this folder). OTLP/HTTP endpoint from `/api/me` (`https://ingest.nochaos.io`), variables identical to the Get started ones (HTTP tab).

**App contract** (port 8080, Docker network `qa-langs-net`):

| Endpoint | Does | Log |
| --- | --- | --- |
| `GET /work?i=N` | calls the HTTP downstream `qa-langs-downstream` (nginx without instrumentation) and, when the language has a ready-made Redis instrumentation, `INCR` on `qa-langs-redis`; 200 | INFO `qa-work ok i=N` |
| `GET /error?i=N` | throws an exception `qa boom ... i=N`; 500 | ERROR `qa-work failed i=N` |

**Steps:** `./run.sh` (or `../run-all.sh java`): builds the image, starts the app, waits for the port (TCP only, without creating a span), sends the requests from inside the network with `curl`, waits for the flush, stops the container with SIGTERM (final flush) and runs `../lib/verify.mjs`, which queries the platform API and takes the cropped screenshots.

## auto: Java agent (zero-code)

**Instrumentation method:** Spring Boot 3.5 (MVC + RestClient + Spring Data Redis/Lettuce + Logback) with no OpenTelemetry dependency; JVM started with `-javaagent:opentelemetry-javaagent.jar` (2.33.1). `server.error.path` was moved so it does not collide with the test `/error` endpoint.

**Files:** [`auto/src/main/java/qa/App.java`](auto/src/main/java/qa/App.java), [`auto/pom.xml`](auto/pom.xml), [`auto/Dockerfile`](auto/Dockerfile)

**Input:** 20 `GET /work` + 5 `GET /error` = 25 requests, 25 log lines with the `qa-work` marker. Service `ql-java-auto-f3`, environment `qa-langs`, run at 2026-11-05 23:00:56 UTC.

**Expected:** in APM 25 requests (SERVER spans) with 5 errors; 25 traces in search, 5 with an error; the `/work` trace with the downstream CLIENT span; one error group with 5 occurrences; metric series with `service_name`; 25 log lines, all with `trace_id` and `span_id` that open the trace.

**Actual** (platform API):

| Check | Result | Detail |
| --- | --- | --- |
| APM: requests (SERVER spans) = sent | ok | 25 of 25 |
| APM: errors = sent | ok | 5 of 5 |
| Traces: search finds all | ok | 25 of 25 (GET /work\|/error); +3 trace(s) outside the requests: CLIENT, HELLO |
| Traces: error filter | ok | 5 of 5 (GET /error) |
| Trace /work: SERVER span + downstream call (CLIENT) | ok | server:GET /work, client:INCR, client:GET |
| Errors: exception group with the occurrences | ok | java.lang.IllegalStateException "qa boom java i=<n>" x5 |
| Errors: a single group per failure (no duplicate) | ok | 1 group(s) for GET /error |
| Metrics: series with the service's service_name | ok | http_client_request_duration_seconds_bucket, http_client_request_duration_seconds_count, http_client_request_duration_seconds_sum, http_server_request_duration_seconds_bucket, http_server_request_duration_seconds_count, http_server_request_duration_seconds_sum, jvm_class_count, jvm_class_loaded_tota |
| Logs: "qa-work" lines = requests | ok | 25 of 25 |
| Logs: trace_id/span_id on every line | ok | 25/25 with trace_id, 25 with span_id |
| Logs→Trace: the log trace_id opens the trace | ok | f0b3a55d64ea182c618cffc5357dc358 HTTP 200 |

- RED: 25 req, 5 errors, rate 20%, p50 1.76 ms, p95 17.09 ms
- spans of trace `f0b3a55d64ea182c618cffc5357dc358`: server `GET /work`, client `INCR`, client `GET`
- metrics: `http_client_request_duration_seconds_bucket`, `http_client_request_duration_seconds_count`, `http_client_request_duration_seconds_sum`, `http_server_request_duration_seconds_bucket`, `http_server_request_duration_seconds_count`, `http_server_request_duration_seconds_sum`, `jvm_class_count`, `jvm_class_loaded_total`, `jvm_class_unloaded_total`, `jvm_cpu_count`, `jvm_cpu_recent_utilization_ratio`, `jvm_cpu_time_seconds_total`, `jvm_gc_duration_seconds_bucket`, `jvm_gc_duration_seconds_count`, `jvm_gc_duration_seconds_sum`, `jvm_memory_committed_bytes`, `jvm_memory_limit_bytes`, `jvm_memory_used_after_last_gc_bytes`, `jvm_memory_used_bytes`, `jvm_thread_count`, `oop_red_calls_total`, `oop_red_duration_milliseconds_bucket`, `oop_red_duration_milliseconds_count`, `oop_red_duration_milliseconds_sum`, `otlp_exporter_exported_total`, `otlp_exporter_seen_total`, `processedLogs_total`, `processedSpans_total`, `queueSize_ratio`
- logs: 25 lines, 25 with trace_id, 25 with span_id, severities ERROR/INFO
- error groups: java.lang.IllegalStateException "qa boom java i=<n>" (GET /error) x5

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

**Instrumentation method:** `com.sun.net.httpserver` (JDK 21) with SDK 1.67 via `AutoConfiguredOpenTelemetrySdk` (reads the same `OTEL_*` variables as the snippet), SERVER/CLIENT spans created in code, W3C context injected by hand into `java.net.http.HttpClient`, manual metrics and Logback → OTLP through `OpenTelemetryAppender` (instrumentation 2.33.1-alpha).

**Files:** [`manual/src/main/java/qa/App.java`](manual/src/main/java/qa/App.java), [`manual/src/main/resources/logback.xml`](manual/src/main/resources/logback.xml), [`manual/pom.xml`](manual/pom.xml)

**Input:** 20 `GET /work` + 5 `GET /error` = 25 requests, 25 log lines with the `qa-work` marker. Service `ql-java-manual-f3`, environment `qa-langs`, run at 2026-11-05 23:02:25 UTC.

**Expected:** in APM 25 requests (SERVER spans) with 5 errors; 25 traces in search, 5 with an error; the `/work` trace with the downstream CLIENT span; one error group with 5 occurrences; metric series with `service_name`; 25 log lines, all with `trace_id` and `span_id` that open the trace.

**Actual** (platform API):

| Check | Result | Detail |
| --- | --- | --- |
| APM: requests (SERVER spans) = sent | ok | 25 of 25 |
| APM: errors = sent | ok | 5 of 5 |
| Traces: search finds all | ok | 25 of 25 (GET /work\|/error) |
| Traces: error filter | ok | 5 of 5 (GET /error) |
| Trace /work: SERVER span + downstream call (CLIENT) | ok | client:GET, server:GET /work |
| Errors: exception group with the occurrences | ok | java.lang.IllegalStateException "qa boom java-manual i=<n>" x5 |
| Errors: a single group per failure (no duplicate) | ok | 1 group(s) for GET /error |
| Metrics: series with the service's service_name | ok | oop_red_calls_total, oop_red_duration_milliseconds_bucket, oop_red_duration_milliseconds_count, oop_red_duration_milliseconds_sum, otlp_exporter_exported_total, otlp_exporter_seen_total, processedLogs_total, processedSpans_total |
| Logs: "qa-work" lines = requests | ok | 25 of 25 |
| Logs: trace_id/span_id on every line | ok | 25/25 with trace_id, 25 with span_id |
| Logs→Trace: the log trace_id opens the trace | ok | 6da63ccf9eddeac37ecf50cd6cb6c61b HTTP 200 |

- RED: 25 req, 5 errors, rate 20%, p50 1.02 ms, p95 1.66 ms
- spans of trace `6da63ccf9eddeac37ecf50cd6cb6c61b`: client `GET`, server `GET /work`
- metrics: `oop_red_calls_total`, `oop_red_duration_milliseconds_bucket`, `oop_red_duration_milliseconds_count`, `oop_red_duration_milliseconds_sum`, `otlp_exporter_exported_total`, `otlp_exporter_seen_total`, `processedLogs_total`, `processedSpans_total`, `qa_request_duration_milliseconds_bucket`, `qa_request_duration_milliseconds_count`, `qa_request_duration_milliseconds_sum`, `qa_requests_total`, `queueSize_ratio`
- logs: 25 lines, 25 with trace_id, 25 with span_id, severities ERROR/INFO
- error groups: java.lang.IllegalStateException "qa boom java-manual i=<n>" (GET /error) x5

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

## Notes

- Agent: Logback with `trace_id`/`span_id` on 100% of the lines; the Lettuce handshake produces `HELLO`/`CLIENT` traces outside the requests (expected).
- Manual: the Logback `OpenTelemetryAppender` also correlates (the context comes from `Span.makeCurrent()`).
- Spring Boot uses `/error` as its error page: without changing `server.error.path`, each failure was logged and counted twice.
