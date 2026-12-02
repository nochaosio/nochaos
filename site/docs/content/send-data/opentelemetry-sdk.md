---
title: OpenTelemetry SDKs
description: Send traces, metrics and logs straight from your application with the official OpenTelemetry SDK of your language, configured by environment variables only.
order: 2
---

nochaos has no SDK of its own for the backend: you use the official
OpenTelemetry SDK or auto-instrumentation agent of your language, and configure
its exporter with the standard environment variables.

## Configuration

```bash
# Works with every OpenTelemetry SDK (Java, .NET, Node.js, Python, Go, Ruby, PHP).
# The environment (dev, qa, production...) comes from the API key.
export OTEL_SERVICE_NAME="checkout"
export OTEL_EXPORTER_OTLP_ENDPOINT="https://ingest.nochaos.example.com"
export OTEL_EXPORTER_OTLP_PROTOCOL="http/protobuf"
export OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer%20<YOUR_API_KEY>"
```

| Variable | Why |
|---|---|
| `OTEL_SERVICE_NAME` | The name of the service in APM, the service map and every filter. Pick it once and keep it. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | The base URL; the SDK appends `/v1/traces`, `/v1/metrics`, `/v1/logs`. |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf` (recommended). `grpc` also works; see [the protocol notes](/send-data/endpoints/#protocol-otlp-http-or-grpc). |
| `OTEL_EXPORTER_OTLP_HEADERS` | The key. `%20` encodes the space after `Bearer`. |

Recommended extras:

```bash
# Version and instance: Deployments compares versions, and the map tells instances apart.
export OTEL_RESOURCE_ATTRIBUTES="service.version=2026.10.3,service.namespace=shop"
# Keep every trace while you start (parent-based, always on is the default of most SDKs).
export OTEL_TRACES_SAMPLER="parentbased_always_on"
```

Setting `service.version` is what makes [Deployments](/apm/deployments/)
work: every new version is detected and compared with the previous one.

## Per language

The variables above are the whole configuration. What changes per language is
how you load the instrumentation.

### Java

```bash
curl -L -o opentelemetry-javaagent.jar \
  https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/latest/download/opentelemetry-javaagent.jar
java -javaagent:./opentelemetry-javaagent.jar -jar app.jar
```

### Node.js

```bash
npm install @opentelemetry/api @opentelemetry/auto-instrumentations-node
node --require @opentelemetry/auto-instrumentations-node/register app.js
```

With ES modules (`"type": "module"`), start with
`--import @opentelemetry/auto-instrumentations-node/register` instead, load
libraries that are patched at require time (such as `ioredis` or `pino`) with
`createRequire`, and on Fastify 5 also register `@fastify/otel`.

### Python

```bash
pip install opentelemetry-distro opentelemetry-exporter-otlp
opentelemetry-bootstrap -a install
opentelemetry-instrument python app.py
```

Behind uvicorn, install `uvicorn[standard]`. The pure-Python HTTP parser drops
the trace context after an `h2c` upgrade (which some clients, such as Java's
HTTP client, send), and traces from different requests end up merged.

### .NET

```bash
dotnet add package OpenTelemetry.AutoInstrumentation
```

Or use the zero-code instrumentation scripts from the OpenTelemetry .NET
project; both read the same variables.

### Go

Go has no agent: add the SDK and the OTLP/HTTP exporters
(`go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp` and friends)
to your `main`. With no options, the exporters read the same `OTEL_*`
variables.

## Logs

Most SDKs export logs once you bridge your logging library (for example the
Java agent captures Logback and Log4j, the Python distro captures `logging`
with `OTEL_PYTHON_LOGGING_AUTO_INSTRUMENTATION_ENABLED=true`). Logs emitted
inside a span carry its trace and span ids, so you can jump from a trace to its
logs.

## Metrics

SDK metrics (HTTP server duration, runtime metrics, your own counters and
histograms) arrive in VictoriaMetrics and are queryable from
[Metrics](/explore/metrics/). Note that RED metrics in APM are computed from
your spans; you do not need to export metrics to get them.

## Prefer a Collector in production

Exporting directly from each process is fine to start. In production, a
[Collector](/send-data/collector/) next to your services batches, retries
through network blips, and keeps the key in one place.
