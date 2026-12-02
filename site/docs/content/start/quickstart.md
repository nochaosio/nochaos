---
title: Quickstart
description: From zero to your first trace in a few minutes. Open nochaos, take the API key and point any OpenTelemetry SDK at the ingestion endpoint.
order: 1
---

## 1. Open nochaos

Open the portal of your installation (with `make dev`,
http://localhost:18080). The first visit asks for the organization and its
admin; after that, people join by invitation from **Settings › Members**.

## 2. Take your API key

Create the first API key on
**Settings › Get started**. Copy it now: the platform stores only a hash of it.
You can create more keys at any time on **Settings › API keys**.

![Settings › Get started: the endpoint, the key and a ready-to-paste snippet per method.](/screens/setup.webp)

Each key belongs to one [environment](/start/concepts/#environments) (for
example `production`), so the environment of your data comes from the key you
use, not from your code.

## 3. Send a trace

Any OpenTelemetry SDK reads its exporter configuration from the environment.
Set these four variables and start your service:

```bash
export OTEL_SERVICE_NAME="checkout"
export OTEL_EXPORTER_OTLP_ENDPOINT="https://ingest.nochaos.example.com"
export OTEL_EXPORTER_OTLP_PROTOCOL="http/protobuf"
export OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer%20<YOUR_API_KEY>"
```

The `%20` is the URL-encoded space between `Bearer` and the key: the SDKs
decode it.

No service at hand? Generate synthetic traces with `telemetrygen`, the
OpenTelemetry load generator:

```bash
docker run --rm --network host \
  ghcr.io/open-telemetry/opentelemetry-collector-contrib/telemetrygen:latest traces \
  --otlp-http \
  --otlp-endpoint ingest.nochaos.example.com:443 \
  --otlp-header 'Authorization="Bearer <YOUR_API_KEY>"' \
  --service checkout --rate 20 --duration 2m --child-spans 2
```

## 4. See it

Open **APM › Services**. The `checkout` service appears within a minute with
its rate, error rate, latency percentiles and Apdex. Click it to see its
endpoints, then open any trace from **APM › Traces**.

![APM › Services: every service with throughput, error rate, latency percentiles and Apdex.](/screens/services.webp)

The **Get started** page also watches for your first data and tells you when it
arrives.

## Next steps

- Send metrics and logs too: the same endpoint and key, see
  [OpenTelemetry SDKs](/send-data/opentelemetry-sdk/).
- Run a [Collector](/send-data/collector/) in front of your services to batch,
  retry and keep the key in one place.
- Monitor [hosts](/send-data/hosts/) and [Kubernetes clusters](/send-data/kubernetes/).
- Create your first [alert](/respond/alerts/).
