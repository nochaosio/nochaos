```text
███▄▄▄▄    ▄██████▄   ▄████████    ▄█    █▄       ▄████████  ▄██████▄     ▄████████
███▀▀▀██▄ ███    ███ ███    ███   ███    ███     ███    ███ ███    ███   ███    ███
███   ███ ███    ███ ███    █▀    ███    ███     ███    ███ ███    ███   ███    █▀
███   ███ ███    ███ ███         ▄███▄▄▄▄███▄▄   ███    ███ ███    ███   ███
███   ███ ███    ███ ███        ▀▀███▀▀▀▀███▀  ▀███████████ ███    ███ ▀███████████
███   ███ ███    ███ ███    █▄    ███    ███     ███    ███ ███    ███          ███
███   ███ ███    ███ ███    ███   ███    ███     ███    ███ ███    ███    ▄█    ███
 ▀█   █▀   ▀██████▀  ████████▀    ███    █▀      ███    █▀   ▀██████▀   ▄████████▀
```

Low-cost OpenTelemetry-native observability platform

## Before you begin

- This isn’t a standalone tool. It’s a set of tools that come together to form a platform
- The platform processes high volumes of observability data using separately managed Apache Flink jobs
- The idea is to use the best of open-source observability by creating a plugin layer between the core and each tool
- The platform aims to offer the same features as major observability platforms like New Relic, Dynatrace, and Datadog

## Install

### Docker Compose, one machine

```sh
git clone https://github.com/nochaosio/nochaos.git
cd nochaos/deploy/compose
./setup.sh             # once: this installation's passwords and keys, in .env
docker compose up -d
```

Open http://localhost:18080 and sign in as `admin`, password `admin`; the
first sign-in asks for your own password. Then, in Settings, create an API key and send OpenTelemetry data
to `http://localhost:14318` (OTLP HTTP) or `localhost:14317` (OTLP gRPC) with
`Authorization: Bearer <key>`. The Get started page has ready-made snippets
for SDKs, the OpenTelemetry Collector, hosts, Kubernetes and the browser.

Needs Docker with Compose v2.24+, about 6 GB of free memory and 2 CPU cores
(2 GB in the lite variant). Details, the lite variant and what to do before
serving a team: [deploy/compose](deploy/compose).

### Kubernetes

```sh
helm install nochaos oci://ghcr.io/nochaosio/charts/nochaos -n nochaos --create-namespace
kubectl -n nochaos port-forward svc/nochaos-edge 8080:8080 4318:4318
```

Kafka and Flink (stream analytics: SLOs, grouped errors, failure patterns,
log patterns) are part of the default install. Values, ingress, external
databases and sizing: [deploy/](deploy).

### From source

For contributors: `make dev` runs the platform built from this checkout
with Docker Compose, `make kind` on a kind cluster. See
[docs/running.md](docs/running.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

## Open-Source Fruit Salad

We built an integration layer that brings together what already works in open-source observability.

- Docker Compose or Kubernetes (Helm), and Envoy
- OpenTelemetry Collector Contrib and Vector
- VictoriaMetrics, VictoriaLogs and VictoriaTraces
- ClickHouse
- Apache Kafka and Apache Flink
- PostgreSQL, Redis and Garage (S3)
- Grafana and Jaeger UI
- OpenFeature and flagd (feature flags)

## Features

Respond
- Alerts: rules on metrics, logs, traces, frontend, probes, LLM cost and SLOs.
- Incidents: declare, track and resolve incidents with a timeline.
- Anomalies: latency, error and traffic spikes found against each service's baseline.

APM
- Services: throughput, error rate, latency percentiles and Apdex per service and endpoint.
- Service map: who calls whom, with request and error rates on every edge.
- Traces: search traces and read the span waterfall with its logs.
- Errors: exceptions grouped by fingerprint, with stack traces and trends.
- Failure patterns: recurring ways requests fail, mined from traces.
- Service catalog: owners, tiers and links for every service.

Infrastructure
- Hosts: CPU, memory, disk, load and network of every host.
- Kubernetes: nodes, pods and workloads of every cluster.

Explore
- Logs: search, filter and live-tail logs, linked to traces.
- Log patterns: similar lines grouped, so new messages stand out.
- Metrics: query any OpenTelemetry metric with PromQL.
- Events: explore business events with search, facets and SQL.
- Funnels: conversion between the steps of your events.

Dashboards
- Dashboards: boards over metrics, logs, spans and events.
- Templates: ready-made dashboards to start from.
- Notebooks: queries and notes side by side, to investigate.

Reliability
- SLOs: objectives with error budgets and burn-rate alerts.
- Synthetic probes: HTTP, TCP, TLS and DNS checks on a schedule.
- Heartbeats: know when a cron job or worker goes silent.
- Probe modules: reusable check definitions for your probes.

Frontend
- Web vitals: LCP, CLS, INP, FCP and TTFB measured in real browsers.
- Session replay: replay real user sessions with their errors and rage clicks.

AI observability
- LLM overview: cost, tokens and latency of every model call.
- Agent runs: each agent run step by step, with loops flagged.
- Prices and budget: model prices and a monthly AI budget.

Platform
- Environments: production, staging and more, separated in one account.
- Notifications: e-mail, Slack, Discord and webhook channels.
- MCP server: AI assistants query your telemetry with read-only keys.
- Access control: admin, member and viewer roles, with two-factor authentication.
- Audit log: a record of every change.
- Configuration as code: dashboards, alerts and SLOs as YAML, applied from CI.
- Data privacy: sensitive values masked before they are stored.

Not released yet
- Deployments: each new version compared with the one before.
- Telemetry flow: watch telemetry move through the pipeline.
- Schema changes: see when your telemetry's shape changes.

## Documentation

How to run it, how the repositories fit together, plugins, the SDK, Flink jobs,
versions and upgrades: [docs/README.md](docs/README.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities as described
in [SECURITY.md](SECURITY.md).

## License

See [LICENSE](LICENSE).
