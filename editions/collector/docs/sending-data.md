# Sending data

nochaos receives OTLP, the OpenTelemetry protocol, on two ports:

| Port | Protocol | Paths |
|---|---|---|
| 4317 | gRPC | the OTLP services |
| 4318 | HTTP | `/v1/traces`, `/v1/metrics`, `/v1/logs` |

In intermediate and professional, every request needs
`Authorization: Bearer <API key>`. A missing or unknown key gets
`Unauthenticated` (gRPC) or `401` (HTTP).

## From an application

Every OpenTelemetry SDK reads the standard environment variables:

```bash
OTEL_SERVICE_NAME=checkout
OTEL_EXPORTER_OTLP_ENDPOINT=https://otel.example.com:4318
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf          # or grpc, with port 4317
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20oma_xxxxxxxx
OTEL_RESOURCE_ATTRIBUTES=service.version=1.4.2
```

The space after `Bearer` must be written as `%20` in
`OTEL_EXPORTER_OTLP_HEADERS`.

Set `service.name` on every service: the APM views group by it. You do not need
to set `deployment.environment.name`; the API key sets it.

## From a Collector agent

Running a Collector next to your applications (on each host, or as a
DaemonSet) lets you add host metrics and file logs, and buffers data during
network blips. Any OpenTelemetry Collector works; `otelcol-oma` includes the
receivers below.

```yaml
receivers:
  otlp:
    protocols:
      grpc:
        endpoint: 127.0.0.1:4317
      http:
        endpoint: 127.0.0.1:4318
  hostmetrics:
    collection_interval: 30s
    scrapers:
      cpu: {}
      memory: {}
      disk: {}
      filesystem: {}
      network: {}
      load: {}
  filelog:
    include: [/var/log/myapp/*.log]

processors:
  resourcedetection:
    detectors: [env, system]
  batch: {}

exporters:
  otlp:
    endpoint: otel.example.com:4317
    headers:
      authorization: Bearer ${env:OMA_API_KEY}

service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [resourcedetection, batch]
      exporters: [otlp]
    metrics:
      receivers: [otlp, hostmetrics]
      processors: [resourcedetection, batch]
      exporters: [otlp]
    logs:
      receivers: [otlp, filelog]
      processors: [resourcedetection, batch]
      exporters: [otlp]
```

## From Kubernetes workloads

Inside the same cluster, send to the `collector` Service of the `nochaos`
namespace:

```yaml
env:
  - name: OTEL_EXPORTER_OTLP_ENDPOINT
    value: http://collector.nochaos.svc:4318
  - name: OTEL_EXPORTER_OTLP_HEADERS
    valueFrom:
      secretKeyRef:
        name: otel-api-key
        key: headers   # Authorization=Bearer%20oma_...
```

The OpenTelemetry Operator can inject SDKs into pods without code changes; set
its exporter endpoint the same way.

## LLM applications

The AI cost dashboard needs spans that follow the GenAI semantic conventions:
`gen_ai.request.model` (or `gen_ai.response.model`) and token counts in
`gen_ai.usage.input_tokens` and `gen_ai.usage.output_tokens`. Instrumentation
libraries that emit them include the OpenTelemetry instrumentations for the
OpenAI and Anthropic SDKs, OpenLLMetry and OpenLIT. Older attribute names
(`prompt_tokens`, `completion_tokens`) are understood too.

Prompt and completion content is only recorded when you turn content capture
on in the instrumentation. If you do, add privacy rules for the personal data
your prompts may contain.

## Checking that data arrives

- The Overview dashboard shows accepted spans, metric points and log records
  per second.
- The Pipeline health dashboard shows refused and failed data.
- A client with a wrong key sees `Unauthenticated` or `401` in its own
  exporter logs.
