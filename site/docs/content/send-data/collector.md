---
title: OpenTelemetry Collector
description: Run the OpenTelemetry Collector between your services and nochaos to batch, retry and hold the API key in one place.
order: 3
---

The [OpenTelemetry Collector](https://opentelemetry.io/docs/collector/)
receives OTLP from your services, batches it and forwards it with your key. It
is the recommended setup in production: applications send to a local address
without credentials, and a network blip is absorbed by the Collector's retry
queue instead of losing data.

Use the **contrib** distribution (`otelcol-contrib`), which has every receiver
and processor referenced in these docs.

## A complete configuration

```yaml
receivers:
  otlp:
    protocols:
      grpc: { endpoint: 0.0.0.0:4317 }
      http: { endpoint: 0.0.0.0:4318 }

processors:
  batch: {}

exporters:
  otlphttp/nochaos:
    endpoint: https://ingest.nochaos.example.com
    headers:
      Authorization: "Bearer ${env:NOCHAOS_TOKEN}"

service:
  pipelines:
    traces:  { receivers: [otlp], processors: [batch], exporters: [otlphttp/nochaos] }
    metrics: { receivers: [otlp], processors: [batch], exporters: [otlphttp/nochaos] }
    logs:    { receivers: [otlp], processors: [batch], exporters: [otlphttp/nochaos] }
```

Run it with the key in the environment:

```bash
docker run -d --name otelcol \
  -e NOCHAOS_TOKEN=<YOUR_API_KEY> \
  -v "$PWD/config.yaml:/etc/otelcol-contrib/config.yaml" \
  -p 4317:4317 -p 4318:4318 \
  otel/opentelemetry-collector-contrib:latest
```

Your services then export to the Collector, with no key:

```bash
export OTEL_EXPORTER_OTLP_ENDPOINT="http://otelcol:4318"
export OTEL_EXPORTER_OTLP_PROTOCOL="http/protobuf"
```

Between your services and your own Collector, gRPC is fine. The public
ingestion endpoint accepts gRPC too, but OTLP/HTTP is the safer choice for
the exporter when proxies sit in between; see
[the protocol notes](/send-data/endpoints/#protocol-otlp-http-or-grpc).

## Keep your existing pipelines

Already running a Collector? Add the `otlphttp/nochaos` exporter and list
it in the pipelines you want to send. You can export to nochaos and to
another backend at the same time while you compare.

## Component names

The configurations here use the classic component names (`otlphttp`,
`hostmetrics`, `resourcedetection`). They work in every release of
`otelcol-contrib`, while the newer snake_case aliases only exist in recent ones
and an older Collector refuses to start with them.

## Several environments

A key belongs to one environment. If one Collector serves several
environments, declare one exporter per key and route with the `routing`
connector, or simply run one Collector per environment.

## Sizing the batch

The ingestion accepts requests up to 4 MiB. The `batch` processor's defaults
(8192 items) stay well under that for typical spans and logs. If you raise
`send_batch_size`, also set `send_batch_max_size` so a burst cannot produce an
oversized request.
