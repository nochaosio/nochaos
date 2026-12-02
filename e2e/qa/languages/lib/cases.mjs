// Metadata for each case (what does not come from result.json): used by
// readme.mjs to write the desk test of each folder.
export const LANGS = {
  python: {
    title: 'Python',
  notes: '- All three paths (auto, manual, gateway) deliver logs with `trace_id`/`span_id` on 100% of the lines.\n- The auto-instrumentation still emits HTTP metrics with the old semantic conventions (`http_server_duration_milliseconds`); the manual SDK only emits what the code creates (`qa_requests_total`, `qa_request_duration_milliseconds`), and the platform adds the `oop_red_*` series derived from spans.\n- Python auto logs carry duplicated `otelTraceID`/`otelSpanID` attributes (FINDINGS D5).\n- On the gateway path the app has no key; the count was exact all the same.',

    cases: {
      auto: { label: 'Auto-instrumentation (zero-code)', how: 'Flask 3.1 + requests + redis-py without a single line of OpenTelemetry. `opentelemetry-distro 0.59b0` + `opentelemetry-bootstrap -a install`, and the process starts with `opentelemetry-instrument python app.py`. Logs from the `logging` module are exported with `OTEL_PYTHON_LOGGING_AUTO_INSTRUMENTATION_ENABLED=true` and `OTEL_LOGS_EXPORTER=otlp`.', files: ['auto/app.py', 'auto/Dockerfile'] },
      manual: { label: 'Manual SDK', how: 'Standard library `http.server`. TracerProvider, MeterProvider and LoggerProvider set up in code (SDK 1.38, OTLP/HTTP exporters), SERVER span with the W3C context extracted from the headers, CLIENT span with `propagate.inject` on `requests`, manual `qa.requests` counter and `qa.request.duration` histogram, `LoggingHandler` on the root logger.', files: ['manual/app.py', 'manual/Dockerfile'] },
      'collector-gateway': { label: 'App → OpenTelemetry Collector (gateway) → nochaos', how: 'The same image as the auto case, but exporting OTLP/HTTP **without a key** to `ql-gateway:4318`. The gateway (`otel/opentelemetry-collector-contrib:0.139.0`) uses the Get started config (`/setup?method=collector`, classic `otlphttp` names) and is the one that holds the key.', files: ['collector-gateway/gateway.yaml', 'run-gateway.sh'] },
    },
  },
  nodejs: {
    title: 'JavaScript (Node.js)',
  notes: '- pino + pino instrumentation: logs with `trace_id`/`span_id` on 100% of the lines (severity in lowercase: `info`/`error`).\n- The node-redis connection produces a `redis-connect` trace outside the requests (expected).\n- **Duplicated error group** (FINDINGS D2): the exception lands on the Express INTERNAL span (`request handler - /error`) and the platform opens a second group `Error "GET /error"` for the SERVER status.',

    cases: {
      auto: { label: 'Auto-instrumentation (zero-code)', how: 'Express 5 + `fetch` (undici) + node-redis 6 + pino 10, with no OpenTelemetry code. Process started with `node --require @opentelemetry/auto-instrumentations-node/register app.js` (0.82.0). pino logs go over OTLP through the pino instrumentation (`OTEL_LOGS_EXPORTER=otlp`).', files: ['auto/app.js', 'auto/package.json', 'auto/Dockerfile'] },
    },
  },
  typescript: {
    title: 'TypeScript',
  notes: '- winston + `@opentelemetry/instrumentation-winston` with `@opentelemetry/winston-transport`: logs with `trace_id`/`span_id` on 100% of the lines.\n- JS SDK 3.x broke the 2.x API: `metricReader` became `metricReaders: [...]` and `BatchLogRecordProcessor` takes `{ exporter }` (the build failed until this was fixed).\n- Same duplicated error group as Node.js (FINDINGS D2).',

    cases: {
      manual: { label: 'SDK configured in code (NodeSDK) + manual spans', how: 'Express 5 compiled with `tsc` 5.9. `tracing.ts` sets up `NodeSDK` 0.301 / SDK 3.1 with OTLP proto exporters (traces, metrics, logs) and only the chosen instrumentations (http, undici, express, winston). The handler creates the INTERNAL span `qa.process` and increments `qa.requests` by hand.', files: ['manual/tracing.ts', 'manual/app.ts', 'manual/package.json', 'manual/Dockerfile'] },
    },
  },
  java: {
    title: 'Java',
  notes: '- Agent: Logback with `trace_id`/`span_id` on 100% of the lines; the Lettuce handshake produces `HELLO`/`CLIENT` traces outside the requests (expected).\n- Manual: the Logback `OpenTelemetryAppender` also correlates (the context comes from `Span.makeCurrent()`).\n- Spring Boot uses `/error` as its error page: without changing `server.error.path`, each failure was logged and counted twice.',

    cases: {
      auto: { label: 'Java agent (zero-code)', how: 'Spring Boot 3.5 (MVC + RestClient + Spring Data Redis/Lettuce + Logback) with no OpenTelemetry dependency; JVM started with `-javaagent:opentelemetry-javaagent.jar` (2.33.1). `server.error.path` was moved so it does not collide with the test `/error` endpoint.', files: ['auto/src/main/java/qa/App.java', 'auto/pom.xml', 'auto/Dockerfile'] },
      manual: { label: 'Manual SDK', how: '`com.sun.net.httpserver` (JDK 21) with SDK 1.67 via `AutoConfiguredOpenTelemetrySdk` (reads the same `OTEL_*` variables as the snippet), SERVER/CLIENT spans created in code, W3C context injected by hand into `java.net.http.HttpClient`, manual metrics and Logback → OTLP through `OpenTelemetryAppender` (instrumentation 2.33.1-alpha).', files: ['manual/src/main/java/qa/App.java', 'manual/src/main/resources/logback.xml', 'manual/pom.xml'] },
    },
  },
  dotnet: {
    title: 'C# (.NET)',
  notes: '- ILogger exported by the auto-instrumentation with `trace_id`/`span_id` on 100% of the lines; `OTEL_DOTNET_AUTO_LOGS_INCLUDE_FORMATTED_MESSAGE=true` so the body comes formatted.\n- The v1.19 installer fails without the GitHub CLI: `SKIP_RELEASE_VERIFICATION=true` (FINDINGS, gap 4).\n- **Error group without the exception type** (FINDINGS D6): the ASP.NET Core auto-instrumentation does not record an `exception` event (not even with `OTEL_DOTNET_AUTO_TRACES_ASPNETCORE_RECORD_EXCEPTION=true`, runs f3 and f4: [verify-f3-without-record-exception.log](results/verify-f3-without-record-exception.log)); it sets `error.type=System.InvalidOperationException` on the SERVER span, which the platform ignores: the group becomes `Error "GET /error"` x5, with no type, message or stack. The count (5) is right; that is why the group verdict is a content failure, not a count failure.',

    cases: {
      auto: { label: '.NET Automatic Instrumentation (zero-code)', how: 'ASP.NET Core 9 minimal API + HttpClient + StackExchange.Redis + ILogger, with no OpenTelemetry package. The image installs `otel-dotnet-auto-install.sh` v1.19.0 and the process starts with `instrument.sh` (CLR profiler + startup hook). The installer now requires the GitHub CLI to verify the release, or `SKIP_RELEASE_VERIFICATION=true`.', files: ['auto/Program.cs', 'auto/qa.csproj', 'auto/Dockerfile'] },
    },
  },
  go: {
    title: 'Go',
  notes: '- Manual: `otelslog` carries `trace_id`/`span_id` when the log call uses `InfoContext(ctx, ...)` (without the `ctx` there is no correlation).\n- go-redis 9.23 sends `CLIENT MAINT_NOTIFICATIONS`, which Redis 8 rejects: a `redis.dial` trace and a `RedisError` group show up (an app problem, shown correctly).\n- eBPF (Beyla): no logs (Beyla does not export application logs) and no exception event; the error becomes a group through the 500 status (`Error "GET /error"`). The SERVER span comes with `in queue`/`processing` and the CLIENT `GET /` to the downstream, with context propagation working inside the Go process.',

    cases: {
      manual: { label: 'Manual SDK', how: '`net/http` (Go 1.27) with SDK 1.47: `otelhttp` on server and client, `redisotel` on go-redis 9, `otelslog` bridge for logs (carries trace_id/span_id from the `context`), manual counter. Go has no in-process zero-code agent.', files: ['manual/main.go', 'manual/go.mod'] },
      'ebpf-beyla': { label: 'eBPF zero-code (Beyla 3.40)', how: 'Go app **without a single line of OpenTelemetry**. `grafana/beyla:3.40.0` runs privileged in the container PID namespace (`--pid=container:ql-go-ebpf`), discovers the process by port 8080 and exports application traces and metrics over OTLP/HTTP straight to nochaos. The service name comes from the `OTEL_SERVICE_NAME` of the observed process. Beyla 2.x does not load on kernel 7.2.', files: ['ebpf-app/main.go', 'run-ebpf.sh'], verdictNote: 'Run at 22:20 UTC (run f1), inside the window in which error grouping was stalled (FINDINGS D1): at that time the group did not exist; this verification was redone at 22:53 with `--range 1h`, when the group had already been created. Logs N/A: Beyla does not export application logs.' },
    },
  },
  php: {
    title: 'PHP',
  notes: '- Monolog + OpenTelemetry handler: logs with `trace_id`/`span_id` on 100% of the lines.\n- The exception is recorded on the Slim INTERNAL span `{closure}`: duplicated group `Error "GET /error"` (FINDINGS D2).\n- The PHP built-in server exports at the end of each request (no long-lived process); it worked, but use php-fpm in production.',

    cases: {
      auto: { label: 'opentelemetry extension + auto-* packages (zero-code)', how: 'Slim 4 + Guzzle + Monolog on the PHP 8.4 built-in server. `pecl install opentelemetry` + `open-telemetry/opentelemetry-auto-slim` and `auto-guzzle` with `OTEL_PHP_AUTOLOAD_ENABLED=true` create the spans with no code; logs go through the `open-telemetry/opentelemetry-logger-monolog` handler (one configuration line in the logger).', files: ['auto/index.php', 'auto/Dockerfile'], verdictNote: 'Run at 22:24 UTC (run f1); the error group only showed up after the verification wait time (FINDINGS D1), so the verification was redone with `--range 1h`.' },
    },
  },
  ruby: {
    title: 'Ruby',
  notes: '- **Without the `opentelemetry-instrumentation-logger` gem no log arrives** (run f1: 0 of 25, [verify-f1-without-logger-gem.log](results/verify-f1-without-logger-gem.log)); it is not part of `instrumentation-all` 0.100.0. With the gem, the Logger carries `trace_id`/`span_id`.\n- Metrics: the Ruby instrumentations do not produce HTTP metrics; the series come from the `oop_red_*` metrics derived from spans.',

    cases: {
      auto: { label: 'instrumentation-all (`use_all`)', how: 'Sinatra 4 + Puma + Net::HTTP + redis-rb + Logger. The only configuration is `OpenTelemetry::SDK.configure(&:use_all)` (opentelemetry-instrumentation-all), with the logs and metrics gems (`opentelemetry-logs-sdk`, `opentelemetry-exporter-otlp-logs`, `opentelemetry-metrics-sdk`, `opentelemetry-exporter-otlp-metrics`). `host_authorization` opened up (Sinatra 4 rejects the container Host with 403).', files: ['auto/app.rb', 'auto/Gemfile', 'auto/Dockerfile'] },
    },
  },
  rust: {
    title: 'Rust',
  notes: '- `opentelemetry-appender-tracing` fills `trace_id`/`span_id` from the active `Context`; the context has to be kept across async with `FutureExt::with_context` (an `attach()` does not cross `.await` and the axum handler must be `Send`).\n- The HTTP exporter needs the `reqwest-rustls` feature for HTTPS.',

    cases: {
      manual: { label: 'Manual SDK', how: 'axum 0.8 + reqwest 0.13 with `opentelemetry`/`opentelemetry_sdk`/`opentelemetry-otlp` 0.33.1 (http-proto, reqwest-rustls). SERVER span with extracted context (`opentelemetry-http`), CLIENT span with injected context, `FutureExt::with_context` to keep the context across async, manual metrics and `tracing` logs → OTLP through the `opentelemetry-appender-tracing` bridge. Rust has no auto-instrumentation.', files: ['manual/src/main.rs', 'manual/Cargo.toml'] },
    },
  },
  cpp: {
    title: 'C++',
  notes: '- The 1.19 logs SDK copies the active span (`WithActiveSpan` / `Scope`) into the log: `trace_id`/`span_id` on 100% of the lines without passing the context by hand.\n- `OTEL_EXPORTER_OTLP_HEADERS` with `%20` worked (the SDK decodes it).\n- The Debian package `opentelemetry-cpp-dev` also requires `libabsl-dev`, `libgrpc++-dev` and `nlohmann-json3-dev` for CMake `find_package`.',

    cases: {
      manual: { label: 'Manual SDK', how: 'opentelemetry-cpp 1.19 from the Debian trixie package (`opentelemetry-cpp-dev`) + cpp-httplib. SERVER span with `HttpTraceContext::Extract`, CLIENT span with `Inject` into the headers, `exception` event by hand (C++ has no `RecordException`), manual counter and logs through the Logs API (`logger->Info/Error` with the active span in the `Scope`). C++ has no auto-instrumentation.', files: ['manual/main.cpp', 'manual/CMakeLists.txt', 'manual/Dockerfile'] },
    },
  },
};
