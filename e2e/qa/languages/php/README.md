# PHP: instrumentation sending to nochaos (desk test)

**Goal:** prove that a real HTTP app in PHP reaches nochaos with traces, metrics and logs, that the platform numbers match exactly what was sent, and record whether the logs carry `trace_id`/`span_id` (the basis for the future logs↔traces correlation).

**Preconditions:** Docker; account `boutique-k8s` (Business plan) with the `qa-langs` environment and a key created by the campaign (`../lib/key.mjs up`, revoked at the end of `../run-all.sh`); credentials read at run time from `results/preprod/accounts.json` (no secret in this folder). OTLP/HTTP endpoint from `/api/me` (`https://ingest.nochaos.io`), variables identical to the Get started ones (HTTP tab).

**App contract** (port 8080, Docker network `qa-langs-net`):

| Endpoint | Does | Log |
| --- | --- | --- |
| `GET /work?i=N` | calls the HTTP downstream `qa-langs-downstream` (nginx without instrumentation) and, when the language has a ready-made Redis instrumentation, `INCR` on `qa-langs-redis`; 200 | INFO `qa-work ok i=N` |
| `GET /error?i=N` | throws an exception `qa boom ... i=N`; 500 | ERROR `qa-work failed i=N` |

**Steps:** `./run.sh` (or `../run-all.sh php`): builds the image, starts the app, waits for the port (TCP only, without creating a span), sends the requests from inside the network with `curl`, waits for the flush, stops the container with SIGTERM (final flush) and runs `../lib/verify.mjs`, which queries the platform API and takes the cropped screenshots.

## auto: opentelemetry extension + auto-* packages (zero-code)

**Instrumentation method:** Slim 4 + Guzzle + Monolog on the PHP 8.4 built-in server. `pecl install opentelemetry` + `open-telemetry/opentelemetry-auto-slim` and `auto-guzzle` with `OTEL_PHP_AUTOLOAD_ENABLED=true` create the spans with no code; logs go through the `open-telemetry/opentelemetry-logger-monolog` handler (one configuration line in the logger).

**Files:** [`auto/index.php`](auto/index.php), [`auto/Dockerfile`](auto/Dockerfile)

**Input:** 20 `GET /work` + 5 `GET /error` = 25 requests, 25 log lines with the `qa-work` marker. Service `ql-php-auto-f1`, environment `qa-langs`, run at 2026-11-05 22:45:36 UTC.

**Expected:** in APM 25 requests (SERVER spans) with 5 errors; 25 traces in search, 5 with an error; the `/work` trace with the downstream CLIENT span; one error group with 5 occurrences; metric series with `service_name`; 25 log lines, all with `trace_id` and `span_id` that open the trace.

**Actual** (platform API):

| Check | Result | Detail |
| --- | --- | --- |
| APM: requests (SERVER spans) = sent | ok | 25 of 25 |
| APM: errors = sent | ok | 5 of 5 |
| Traces: search finds all | ok | 25 of 25 (GET /work\|/error) |
| Traces: error filter | ok | 5 of 5 (GET /error) |
| Trace /work: SERVER span + downstream call (CLIENT) | ok | internal:{closure}, server:GET /work, client:GET |
| Errors: exception group with the occurrences | ok | Error "GET /error" x5, RuntimeException "qa boom php i=<n>" x5 |
| Errors: a single group per failure (no duplicate) | **failed** | 2 group(s) for GET /error |
| Metrics: series with the service's service_name | ok | oop_red_calls_total, oop_red_duration_milliseconds_bucket, oop_red_duration_milliseconds_count, oop_red_duration_milliseconds_sum |
| Logs: "qa-work" lines = requests | ok | 25 of 25 |
| Logs: trace_id/span_id on every line | ok | 25/25 with trace_id, 25 with span_id |
| Logs→Trace: the log trace_id opens the trace | ok | 5cd41151792e23e7581a04320627b442 HTTP 200 |

- RED: 25 req, 5 errors, rate 20%, p50 1.22 ms, p95 3.59 ms
- spans of trace `5cd41151792e23e7581a04320627b442`: internal `{closure}`, server `GET /work`, client `GET`
- metrics: `oop_red_calls_total`, `oop_red_duration_milliseconds_bucket`, `oop_red_duration_milliseconds_count`, `oop_red_duration_milliseconds_sum`
- logs: 25 lines, 25 with trace_id, 25 with span_id, severities ERROR/INFO
- error groups: Error "GET /error" (GET /error) x5; RuntimeException "qa boom php i=<n>" ({closure}) x5

**Verdict: PASSED WITH NOTES** (traces PASS, metrics PASS, logs PASS, log↔trace PASS, error group PASSED WITH NOTES)

Run at 22:24 UTC (run f1); the error group only showed up after the verification wait time (FINDINGS D1), so the verification was redone with `--range 1h`.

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

- Monolog + OpenTelemetry handler: logs with `trace_id`/`span_id` on 100% of the lines.
- The exception is recorded on the Slim INTERNAL span `{closure}`: duplicated group `Error "GET /error"` (FINDINGS D2).
- The PHP built-in server exports at the end of each request (no long-lived process); it worked, but use php-fpm in production.
