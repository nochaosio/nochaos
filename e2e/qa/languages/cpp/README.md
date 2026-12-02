# C++: instrumentation sending to nochaos (desk test)

**Goal:** prove that a real HTTP app in C++ reaches nochaos with traces, metrics and logs, that the platform numbers match exactly what was sent, and record whether the logs carry `trace_id`/`span_id` (the basis for the future logs↔traces correlation).

**Preconditions:** Docker; account `boutique-k8s` (Business plan) with the `qa-langs` environment and a key created by the campaign (`../lib/key.mjs up`, revoked at the end of `../run-all.sh`); credentials read at run time from `results/preprod/accounts.json` (no secret in this folder). OTLP/HTTP endpoint from `/api/me` (`https://ingest.nochaos.io`), variables identical to the Get started ones (HTTP tab).

**App contract** (port 8080, Docker network `qa-langs-net`):

| Endpoint | Does | Log |
| --- | --- | --- |
| `GET /work?i=N` | calls the HTTP downstream `qa-langs-downstream` (nginx without instrumentation) and, when the language has a ready-made Redis instrumentation, `INCR` on `qa-langs-redis`; 200 | INFO `qa-work ok i=N` |
| `GET /error?i=N` | throws an exception `qa boom ... i=N`; 500 | ERROR `qa-work failed i=N` |

**Steps:** `./run.sh` (or `../run-all.sh cpp`): builds the image, starts the app, waits for the port (TCP only, without creating a span), sends the requests from inside the network with `curl`, waits for the flush, stops the container with SIGTERM (final flush) and runs `../lib/verify.mjs`, which queries the platform API and takes the cropped screenshots.

## manual: Manual SDK

**Instrumentation method:** opentelemetry-cpp 1.19 from the Debian trixie package (`opentelemetry-cpp-dev`) + cpp-httplib. SERVER span with `HttpTraceContext::Extract`, CLIENT span with `Inject` into the headers, `exception` event by hand (C++ has no `RecordException`), manual counter and logs through the Logs API (`logger->Info/Error` with the active span in the `Scope`). C++ has no auto-instrumentation.

**Files:** [`manual/main.cpp`](manual/main.cpp), [`manual/CMakeLists.txt`](manual/CMakeLists.txt), [`manual/Dockerfile`](manual/Dockerfile)

**Input:** 20 `GET /work` + 5 `GET /error` = 25 requests, 25 log lines with the `qa-work` marker. Service `ql-cpp-manual-f1`, environment `qa-langs`, run at 2026-11-05 22:34:31 UTC.

**Expected:** in APM 25 requests (SERVER spans) with 5 errors; 25 traces in search, 5 with an error; the `/work` trace with the downstream CLIENT span; one error group with 5 occurrences; metric series with `service_name`; 25 log lines, all with `trace_id` and `span_id` that open the trace.

**Actual** (platform API):

| Check | Result | Detail |
| --- | --- | --- |
| APM: requests (SERVER spans) = sent | ok | 25 of 25 |
| APM: errors = sent | ok | 5 of 5 |
| Traces: search finds all | ok | 25 of 25 (GET /work\|/error) |
| Traces: error filter | ok | 5 of 5 (GET /error) |
| Trace /work: SERVER span + downstream call (CLIENT) | ok | server:GET /work, client:GET |
| Errors: exception group with the occurrences | ok | std::runtime_error "qa boom cpp i=<n>" x5 |
| Errors: a single group per failure (no duplicate) | ok | 1 group(s) for GET /error |
| Metrics: series with the service's service_name | ok | oop_red_calls_total, oop_red_duration_milliseconds_bucket, oop_red_duration_milliseconds_count, oop_red_duration_milliseconds_sum, qa_requests_total |
| Logs: "qa-work" lines = requests | ok | 25 of 25 |
| Logs: trace_id/span_id on every line | ok | 25/25 with trace_id, 25 with span_id |
| Logs→Trace: the log trace_id opens the trace | ok | 6b20f08a39271b6d32362f0007e6e126 HTTP 200 |

- RED: 25 req, 5 errors, rate 20%, p50 0.24 ms, p95 0.49 ms
- spans of trace `6b20f08a39271b6d32362f0007e6e126`: server `GET /work`, client `GET`
- metrics: `oop_red_calls_total`, `oop_red_duration_milliseconds_bucket`, `oop_red_duration_milliseconds_count`, `oop_red_duration_milliseconds_sum`, `qa_requests_total`
- logs: 25 lines, 25 with trace_id, 25 with span_id, severities ERROR/INFO
- error groups: std::runtime_error "qa boom cpp i=<n>" (GET /error) x5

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

- The 1.19 logs SDK copies the active span (`WithActiveSpan` / `Scope`) into the log: `trace_id`/`span_id` on 100% of the lines without passing the context by hand.
- `OTEL_EXPORTER_OTLP_HEADERS` with `%20` worked (the SDK decodes it).
- The Debian package `opentelemetry-cpp-dev` also requires `libabsl-dev`, `libgrpc++-dev` and `nlohmann-json3-dev` for CMake `find_package`.
