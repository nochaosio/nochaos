---
title: nochaos docs
description: Documentation for nochaos, OpenTelemetry-native observability for small and mid-sized teams.
---

## What nochaos is

nochaos is an observability platform built on open source. You instrument
your services with [OpenTelemetry](https://opentelemetry.io), point the
exporter at one endpoint with one API key, and get APM (rate, errors and
latency for every service and endpoint), distributed traces, logs, metrics,
business events, browser sessions and alerts, explored side by side.

There is no proprietary agent. Anything that speaks OTLP works: the official
SDKs for every language, the OpenTelemetry Collector, the Kubernetes Operator.
If you leave, your instrumentation stays where it is.

## How these docs are organized

- **Start**: a quickstart that ends with a trace on screen, and the few concepts
  you need (accounts, environments, API keys).
- **Send data**: one page per way of sending telemetry, with configurations you
  can paste.
- **Explore**: what each screen of the portal answers and where its data comes
  from.
- **Account**: how usage is counted and limited, members and
  roles, data privacy.
- **Reference**: how the platform works, every ingestion response and the fixes
  for the problems people actually hit.

```bash
export OTEL_EXPORTER_OTLP_ENDPOINT="https://ingest.nochaos.example.com"
export OTEL_EXPORTER_OTLP_PROTOCOL="http/protobuf"
export OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer%20<YOUR_API_KEY>"
export OTEL_SERVICE_NAME="checkout"
```
