# FINDINGS: qa/languages (instrumentation in 10 languages)

Campaign of 2026-11-05 on the `boutique-k8s` account (Business), environment `qa-langs`.
Severity: **High** (data lost or feature down), **Medium** (data wrong or
confusing, with a workaround), **Low** (noise, cosmetic). Evidence paths are
relative to this folder.

## Defects

### D1 (High) Error groups stopped being created for ~45 min and the failures from that window never became groups

- **What happens:** between 21:37 and 22:20 UTC no new error group was
  created in the tenant (all environments; the `qa/k8s-operator` track saw the
  same thing in the same window). APM, traces, service map, logs and metrics
  stayed correct: the 9 services of run `f1` executed in that window have 5/5
  errors in RED and 5/5 traces with errors, but **0 groups**. When grouping came
  back (first new group at 22:20:35), only new traffic was grouped: the
  failures from the window still have no group hours later (loss, not delay).
- **Reproduce:** send exceptions during the window and query
  `GET /api/errors?range=6h&env=qa-langs`; compare with
  `GET /api/traces/search?service=<svc>&errors=true`.
- **Evidence:** [evidence-error-groups-timeline.txt](evidence-error-groups-timeline.txt)
  (gap between 21:37:21 and 22:20:35), [evidence-f1-lost-error-groups.txt](evidence-f1-lost-error-groups.txt)
  (9 cases with traces/logs/metrics PASSOU (PASS) and "nenhum grupo" (no group)). Hypothesis: the error
  aggregation job (Flink) got stuck and, when it came back, started from the latest
  offset; I did not look at the cluster (out of scope).
- **Expected:** grouping resumes from where it stopped (no loss), and an
  internal alert fires when the job stops.

### D2 (Medium) One failure becomes two error groups when the exception is recorded on a child span

- **Affected languages:** Node.js (auto-instrumentation, Express), TypeScript
  (NodeSDK + Express) and PHP (auto-slim). In all three the exception lands on the
  INTERNAL span (`request handler - /error`, `{closure}`) and the SERVER span only has
  an error status.
- **What happens:** besides the correct group (`Error "qa boom node i=<n>"`,
  5 occurrences) the platform creates a second `Error` group whose "message" is the
  span name (`GET /error`), also with 5 occurrences. The Errors page shows
  twice the groups and occurrences for the same failure. Python, Java, .NET,
  Go, Ruby, Rust and C++ (exception on the SERVER span) produce a single group.
- **Reproduce:** `nodejs/run.sh`, `typescript/run.sh` or `php/run.sh` and
  `GET /api/errors?range=1h&env=qa-langs`.
- **Evidence:** the "single group per failure" check in
  `nodejs/results/auto/verify.log`, `typescript/results/manual/verify.log`,
  `php/results/auto/verify.log`; the timeline above (pairs `GET /error` +
  `request handler - /error` / `{closure}`).
- **Expected:** when the trace has an `exception` event on any span, the
  SERVER error status belongs to the same group (do not open a "status only"
  group); a status-only group should have a useful message (e.g. `HTTP 500`).

### D3 (Medium) OTLP logs show up with level "UNK" in the logs explorer

- Every language sends `severity_text` (INFO/ERROR, or info/error in
  pino/winston) and `severity_number`; the field is stored (`severity_text` in the
  LogsQL API), but the explorer (embedded Grafana in Logs) shows every line
  as `UNK` and the level buttons (error, info...) do not filter.
- **Evidence:** `*/results/*/04-trace-logs.png` (e.g.
  [python/results/auto/04-trace-logs.png](python/results/auto/04-trace-logs.png)).
- **Expected:** map `severity_text`/`severity_number` to the level field
  the datasource uses (`level`/`detected_level`).

### D4 (High, operational/security) Login blocking by IP locks out legitimate users

- During the campaign the correct `boutique-k8s` login got
  `HTTP 429 {"error":"too many failed attempts, try again in 15 minutes"}`
  even though this track only made successful logins: the failures came from
  another track (`qa/security`, brute force) on the same IP. Every user behind the
  same NAT (office, VPN) can be blocked by third parties; each new
  attempt restarts the window.
- **Workaround applied:** `lib/session.mjs` reuses the session (one login per
  campaign).
- **Expected:** limit by (account, IP) and/or require a CAPTCHA instead of blocking
  correct credentials.

### D5 (Low) Duplicated trace fields in auto-instrumented Python logs

- Every Python log (`OTEL_PYTHON_LOGGING_AUTO_INSTRUMENTATION_ENABLED`) arrives
  with `trace_id`/`span_id` **and** with the attributes `otelTraceID`, `otelSpanID`,
  `otelServiceName`, `otelTraceSampled` (injected into the `LogRecord` by the
  instrumentation). Noise and billed bytes; the platform could drop them
  at ingestion when `trace_id` exists.

### D6 (Medium) Errors without an `exception` event ignore the `error.type` attribute

- **.NET (auto-instrumentation 1.19)** marks the SERVER span with
  `error.type=System.InvalidOperationException` (stable HTTP semantic conventions) and does not
  record an `exception` event. The platform creates the group with the generic type
  `Error` and message = span name (`GET /error`); the same applies to eBPF
  (`error.type=500`). The real exception type was on the span and was dropped.
- **Evidence:** `dotnet/results/auto/verify.log` (group `Error "GET /error"`
  x5) and the `/error` span with `error.type` (query in
  `dotnet/results/auto/result.json` > `observed`).
- **Expected:** without an `exception` event, use `error.type` as the group type and
  `otel.status_description`/`http.response.status_code` as the message.

## Documentation gaps (Get started and docs)

1. **SDK: only environment variables, without the "how to run" for each language.** The
   snippet says "Works with every OpenTelemetry SDK (Java, .NET, Node.js,
   Python, Go, Ruby, PHP)" but does not show `opentelemetry-instrument`,
   `-javaagent`, the .NET `instrument.sh`, the PHP extension or Ruby's
   `use_all`. **Rust and C++ are not mentioned** (both worked 100%
   with the manual SDK).
2. **Logs do not go out without extra variables** that the snippet does not mention: Python needs
   `OTEL_LOGS_EXPORTER=otlp` and `OTEL_PYTHON_LOGGING_AUTO_INSTRUMENTATION_ENABLED=true`.
3. **Ruby: logs require the `opentelemetry-instrumentation-logger` gem**, which is not
   part of `opentelemetry-instrumentation-all` (0.100.0), plus
   `opentelemetry-logs-sdk` and `opentelemetry-exporter-otlp-logs`. Without it,
   0 of 25 logs arrived ([ruby/results/verify-f1-without-logger-gem.log](ruby/results/verify-f1-without-logger-gem.log)).
4. **.NET: the `otel-dotnet-auto-install.sh` v1.19 installer requires the GitHub CLI**
   to verify the release, or `SKIP_RELEASE_VERIFICATION=true`; in a
   plain Dockerfile it fails.
5. **PHP:** needs `pecl install opentelemetry`, the
   `open-telemetry/opentelemetry-auto-<framework>` packages and
   `OTEL_PHP_AUTOLOAD_ENABLED=true`; logs only work with the Monolog handler.
6. **eBPF (Beyla/OBI) is not a Get started method**, even though it works (traces
   and metrics with an exact count, see `go/`). It is worth documenting the
   Beyla >= 3.39 requirement on kernel 7.x and `--pid=container:` so it does not
   instrument unrelated processes.
7. **JS SDK 3.x changed the API** (`metricReader` became `metricReaders: []`,
   `BatchLogRecordProcessor({ exporter })`): programmatic NodeSDK examples
   in the docs need the current version.
8. A "language matrix" page (this README) with what each SDK sends
   (traces, metrics, logs, trace_id in logs) would help the customer choose the
   method.

## Improvements

- An error group without an exception (eBPF, status 500) shows up as type `Error` with
  message = operation name (`GET /error`): show `HTTP 500` or the
  `http.response.status_code`.
- "Logs for this trace" opens Grafana (iframe) with the LogsQL query; a native list
  in the trace itself (logs already have `trace_id` in 13 of 13 methods with
  logs) would be the basis for the logs↔traces correlation feature.
- Expose the absolute `requests`/`errors` from the RED endpoint (they already exist) in the
  Services UI too, which today shows only req/s (0.03 req/s for 25 requests does not
  help for low-traffic services).

## Problems on the app side (not the platform), recorded to avoid confusion

- **Go + go-redis 9.23 with Redis 8:** the client sends
  `CLIENT MAINT_NOTIFICATIONS` and the server answers with an error; this produces a
  `redis.dial` trace and an error span inside the first `/work`. The platform
  showed it correctly (group `RedisError`).
- **Spring Boot:** `/error` is the default path of `BasicErrorController`; the
  test endpoint collided (log and exception doubled). Changed with
  `server.error.path`.
- **Sinatra 4:** `host_authorization` rejects the container Host with 403.
