---
title: How it works
description: The path of your telemetry from the SDK to the stores of your installation, and what runs along the way.
order: 1
---

nochaos is built from open-source components (OpenTelemetry Collector,
Envoy, Kafka, Flink, VictoriaMetrics, VictoriaLogs, VictoriaTraces, ClickHouse,
Grafana) and a few services of its own that tie them together. It runs with Docker Compose (`make dev`) or on Kubernetes with the
Helm charts in [nochaos-helm-charts](https://github.com/nochaosio/nochaos-helm-charts).

## The path of a span

```flow
Your app | OTel SDK -> Collector | optional, yours -> Edge | TLS, Envoy -> Authorization | key, status, rate -> Gateway collectors | per signal
Kafka | durable buffer -> Consumers | span metrics -> Tenant router | privacy masking -> Stores | fixed stack
```

1. **Edge.** Requests arrive at an Envoy gateway (put TLS in front of it
   in production). Before anything is stored, an authorization service checks
   the API key, the account's status, the ingestion rate and the payload
   limits, and answers `400`, `401`, `403` or `429` right there. Accepted
   requests carry the account and environment onward; nothing in the payload
   can change them.
2. **Gateway collectors** (OpenTelemetry Collectors, and Vector for events)
   receive OTLP per signal and write it to **Kafka**. Your request gets its
   `200` only after Kafka has stored it.
3. **Consumers** read from Kafka. For traces, they also compute the RED
   metrics (calls and duration histograms) that APM uses. A backend that is
   slow or briefly unavailable is retried for up to 5 minutes.
4. The **tenant router** applies your [data privacy](/account/data-privacy/)
   rules and writes each signal into its store: VictoriaTraces,
   VictoriaLogs, VictoriaMetrics and ClickHouse.

## Stream analytics

In parallel with storage, **Apache Flink** jobs read the same Kafka topics as
they arrive:

| Job | Feeds |
|---|---|
| Usage | Live usage per account and signal, daily and monthly totals |
| Insights | Services, trace counts, logs by severity, error groups |
| Trace analytics | [Service map](/apm/service-map/), [SLO](/reliability/slos/) indicators, [Deployments](/apm/deployments/), [Failure patterns](/apm/failure-patterns/) |
| Log patterns | [Log templates](/explore/logs/#log-patterns), new and surging |
| Schema drift | [Schema changes](/account/schema-changes/) |

Every key in these jobs starts with the account and the environment, and the
state each environment can hold is bounded, so a very busy environment cannot
crowd out the others.

## The stores

```flow
Tenant router | writes -> VictoriaTraces | traces -> VictoriaLogs | logs -> VictoriaMetrics | metrics, RED -> ClickHouse | events -> Grafana + Jaeger UI | your session
```

The stores are one fixed stack deployed with the platform: the containers of
`make dev`, or the `nochaos-stores` Helm chart (nochaos-helm-charts) on
Kubernetes, with retention set in that chart's values. The platform does not
create them per account: it reads and writes them at fixed URLs.

## The portal

The portal is a single-page application talking to one API. The API reads the
stores directly for the APM, traces, events and infrastructure screens,
reads the stream analytics tables for the map, SLOs, deployments and
patterns, and proxies Grafana and Jaeger UI with your session. Alerts are
evaluated every 60 seconds by a separate service against the same stores.

Product modules (APM, Logs, Metrics, Events, Alerts, SLOs, Frontend...) are
switched with [OpenFeature](https://openfeature.dev) feature flags, so a module
can be turned off without a deploy.

## Browser sessions

Browser sessions take a separate path: the RUM collector validates the batches
from the [browser SDK](/send-data/browser/), derives errors, clicks,
navigations and Web Vitals, stores recording chunks in object storage and the
aggregates in PostgreSQL.
