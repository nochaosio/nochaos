# Go: instrumentation sending to nochaos (desk test)

**Goal:** prove that a real HTTP app in Go reaches nochaos with traces, metrics and logs, that the platform numbers match exactly what was sent, and record whether the logs carry `trace_id`/`span_id` (the basis for the future logs↔traces correlation).

**Preconditions:** Docker; account `boutique-k8s` (Business plan) with the `qa-langs` environment and a key created by the campaign (`../lib/key.mjs up`, revoked at the end of `../run-all.sh`); credentials read at run time from `results/preprod/accounts.json` (no secret in this folder). OTLP/HTTP endpoint from `/api/me` (`https://ingest.nochaos.io`), variables identical to the Get started ones (HTTP tab).

**App contract** (port 8080, Docker network `qa-langs-net`):

| Endpoint | Does | Log |
| --- | --- | --- |
| `GET /work?i=N` | calls the HTTP downstream `qa-langs-downstream` (nginx without instrumentation) and, when the language has a ready-made Redis instrumentation, `INCR` on `qa-langs-redis`; 200 | INFO `qa-work ok i=N` |
| `GET /error?i=N` | throws an exception `qa boom ... i=N`; 500 | ERROR `qa-work failed i=N` |

**Steps:** `./run.sh` (or `../run-all.sh go`): builds the image, starts the app, waits for the port (TCP only, without creating a span), sends the requests from inside the network with `curl`, waits for the flush, stops the container with SIGTERM (final flush) and runs `../lib/verify.mjs`, which queries the platform API and takes the cropped screenshots.

## manual: Manual SDK

**Instrumentation method:** `net/http` (Go 1.27) with SDK 1.47: `otelhttp` on server and client, `redisotel` on go-redis 9, `otelslog` bridge for logs (carries trace_id/span_id from the `context`), manual counter. Go has no in-process zero-code agent.

**Files:** [`manual/main.go`](manual/main.go), [`manual/go.mod`](manual/go.mod)

**Input:** 20 `GET /work` + 5 `GET /error` = 25 requests, 25 log lines with the `qa-work` marker. Service `ql-go-manual-f3`, environment `qa-langs`, run at 2026-11-05 23:08:14 UTC.

**Expected:** in APM 25 requests (SERVER spans) with 5 errors; 25 traces in search, 5 with an error; the `/work` trace with the downstream CLIENT span; one error group with 5 occurrences; metric series with `service_name`; 25 log lines, all with `trace_id` and `span_id` that open the trace.

**Actual** (platform API):

| Check | Result | Detail |
| --- | --- | --- |
| APM: requests (SERVER spans) = sent | ok | 25 of 25 |
| APM: errors = sent | ok | 5 of 5 |
| Traces: search finds all | ok | 25 of 25 (GET /work\|/error); +1 trace(s) outside the requests: redis.dial |
| Traces: error filter | ok | 5 of 5 (GET /error); +1 trace(s) with an error in another operation: GET /work |
| Trace /work: SERVER span + downstream call (CLIENT) | ok | server:GET /work, client:incr, client:HTTP GET |
| Errors: exception group with the occurrences | ok | *errors.errorString "qa boom go i=<n>" x5, github.com/redis/go-redis/v9/internal/proto.RedisError "ERR unknown subcommand 'maint_notifications'. Try CLIENT HELP." x1 |
| Errors: a single group per failure (no duplicate) | ok | 1 group(s) for GET /error; +1 group(s) from other app operations |
| Metrics: series with the service's service_name | ok | http_client_request_body_size_bytes_bucket, http_client_request_body_size_bytes_count, http_client_request_body_size_bytes_sum, http_client_request_duration_seconds_bucket, http_client_request_duration_seconds_count, http_client_request_duration_seconds_sum, http_server_request_body_size_bytes_bucke |
| Logs: "qa-work" lines = requests | ok | 25 of 25 |
| Logs: trace_id/span_id on every line | ok | 25/25 with trace_id, 25 with span_id |
| Logs→Trace: the log trace_id opens the trace | ok | 405e0bd2d8da0fbf78e3f3f4d4fa2d13 HTTP 200 |

- RED: 25 req, 5 errors, rate 20%, p50 0.18 ms, p95 0.23 ms
- spans of trace `405e0bd2d8da0fbf78e3f3f4d4fa2d13`: server `GET /work`, client `incr`, client `HTTP GET`
- metrics: `http_client_request_body_size_bytes_bucket`, `http_client_request_body_size_bytes_count`, `http_client_request_body_size_bytes_sum`, `http_client_request_duration_seconds_bucket`, `http_client_request_duration_seconds_count`, `http_client_request_duration_seconds_sum`, `http_server_request_body_size_bytes_bucket`, `http_server_request_body_size_bytes_count`, `http_server_request_body_size_bytes_sum`, `http_server_request_duration_seconds_bucket`, `http_server_request_duration_seconds_count`, `http_server_request_duration_seconds_sum`, `http_server_response_body_size_bytes_bucket`, `http_server_response_body_size_bytes_count`, `http_server_response_body_size_bytes_sum`, `oop_red_calls_total`, `oop_red_duration_milliseconds_bucket`, `oop_red_duration_milliseconds_count`, `oop_red_duration_milliseconds_sum`, `qa_requests_total`
- logs: 25 lines, 25 with trace_id, 25 with span_id, severities ERROR/INFO
- error groups: *errors.errorString "qa boom go i=<n>" (GET /error) x5; github.com/redis/go-redis/v9/internal/proto.RedisError "ERR unknown subcommand 'maint_notifications'. Try CLIENT HELP." (client) x1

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

## ebpf-beyla: eBPF zero-code (Beyla 3.40)

**Instrumentation method:** Go app **without a single line of OpenTelemetry**. `grafana/beyla:3.40.0` runs privileged in the container PID namespace (`--pid=container:ql-go-ebpf`), discovers the process by port 8080 and exports application traces and metrics over OTLP/HTTP straight to nochaos. The service name comes from the `OTEL_SERVICE_NAME` of the observed process. Beyla 2.x does not load on kernel 7.2.

**Files:** [`ebpf-app/main.go`](ebpf-app/main.go), [`run-ebpf.sh`](run-ebpf.sh)

**Input:** 20 `GET /work` + 5 `GET /error` = 25 requests, 25 log lines with the `qa-work` marker. Service `ql-go-ebpf-f1`, environment `qa-langs`, run at 2026-11-05 22:53:08 UTC.

**Expected:** in APM 25 requests (SERVER spans) with 5 errors; 25 traces in search, 5 with an error; the `/work` trace with the downstream CLIENT span; one error group with 5 occurrences; metric series with `service_name`; 25 log lines, all with `trace_id` and `span_id` that open the trace.

**Actual** (platform API):

| Check | Result | Detail |
| --- | --- | --- |
| APM: requests (SERVER spans) = sent | ok | 25 of 25 |
| APM: errors = sent | ok | 5 of 5 |
| Traces: search finds all | ok | 25 of 25 (GET /work\|/error) |
| Traces: error filter | ok | 5 of 5 (GET /error) |
| Trace /work: SERVER span + downstream call (CLIENT) | ok | internal:in queue, server:GET /work, client:GET /, internal:processing |
| Errors: exception group with the occurrences | ok | Error "GET /error" x5 |
| Errors: a single group per failure (no duplicate) | ok | 1 group(s) for GET /error |
| Metrics: series with the service's service_name | ok | http_client_request_body_size_bytes_bucket, http_client_request_body_size_bytes_count, http_client_request_body_size_bytes_sum, http_client_request_duration_seconds_bucket, http_client_request_duration_seconds_count, http_client_request_duration_seconds_sum, http_client_response_body_size_bytes_buck |
| Logs: "qa-work" lines = requests | N/A | does not apply to the method |

- RED: 25 req, 5 errors, rate 20%, p50 0.18 ms, p95 0.38 ms
- spans of trace `7ede438e71aa5cb87831119a53a15c8a`: internal `in queue`, server `GET /work`, client `GET /`, internal `processing`
- metrics: `http_client_request_body_size_bytes_bucket`, `http_client_request_body_size_bytes_count`, `http_client_request_body_size_bytes_sum`, `http_client_request_duration_seconds_bucket`, `http_client_request_duration_seconds_count`, `http_client_request_duration_seconds_sum`, `http_client_response_body_size_bytes_bucket`, `http_client_response_body_size_bytes_count`, `http_client_response_body_size_bytes_sum`, `http_server_request_body_size_bytes_bucket`, `http_server_request_body_size_bytes_count`, `http_server_request_body_size_bytes_sum`, `http_server_request_duration_seconds_bucket`, `http_server_request_duration_seconds_count`, `http_server_request_duration_seconds_sum`, `http_server_response_body_size_bytes_bucket`, `http_server_response_body_size_bytes_count`, `http_server_response_body_size_bytes_sum`, `oop_red_calls_total`, `oop_red_duration_milliseconds_bucket`, `oop_red_duration_milliseconds_count`, `oop_red_duration_milliseconds_sum`, `target_info`
- error groups: Error "GET /error" (GET /error) x5

**Verdict: PASS** (traces PASS, metrics PASS, logs N/A, log↔trace N/A, error group PASS)

Run at 22:20 UTC (run f1), inside the window in which error grouping was stalled (FINDINGS D1): at that time the group did not exist; this verification was redone at 22:53 with `--range 1h`, when the group had already been created. Logs N/A: Beyla does not export application logs.

**Evidence:**

Service row in APM > Services (environment qa-langs, 15 min):

![01-service-apm.png](results/ebpf-beyla/01-service-apm.png)

Waterfall of a `GET /work` trace (SERVER + downstream CLIENT + Redis when present):

![02-trace-work.png](results/ebpf-beyla/02-trace-work.png)

Error group of the exception thrown in `/error`:

![03-error-group.png](results/ebpf-beyla/03-error-group.png)

Outputs: [result.json](results/ebpf-beyla/result.json), [verify.log](results/ebpf-beyla/verify.log), [traffic.txt](results/ebpf-beyla/traffic.txt), [app.log](results/ebpf-beyla/app.log)

## Notes

- Manual: `otelslog` carries `trace_id`/`span_id` when the log call uses `InfoContext(ctx, ...)` (without the `ctx` there is no correlation).
- go-redis 9.23 sends `CLIENT MAINT_NOTIFICATIONS`, which Redis 8 rejects: a `redis.dial` trace and a `RedisError` group show up (an app problem, shown correctly).
- eBPF (Beyla): no logs (Beyla does not export application logs) and no exception event; the error becomes a group through the 500 status (`Error "GET /error"`). The SERVER span comes with `in queue`/`processing` and the CLIENT `GET /` to the downstream, with context propagation working inside the Go process.
