# nochaos

Self-hosted observability for small teams, built on OpenTelemetry.

nochaos is an OpenTelemetry Collector distribution plus ready-to-run
deployments that store traces, metrics and logs and show them in Grafana. You
pick a profile, run one command, and point your applications at it. Everything
is open source under the Apache License 2.0, with no paid edition and no
feature held back.

```mermaid
flowchart LR
  apps[Your services<br/>OpenTelemetry SDKs] -->|OTLP| col[otelcol-oma]
  col --> vm[(VictoriaMetrics)]
  col --> vl[(VictoriaLogs)]
  col --> vt[(VictoriaTraces)]
  vm --> g[Grafana]
  vl --> g
  vt --> g
```

## Why

Most observability stacks are either a SaaS bill that grows with every log
line or a weekend of wiring a dozen projects together. nochaos is the
wiring, done once, tested and documented:

- **OpenTelemetry native.** OTLP over gRPC and HTTP in, nothing proprietary on
  the wire. Every SDK and the upstream Collector work unchanged.
- **Small footprint.** The basic profile runs in about 1 GiB of RAM on a single
  host. The VictoriaMetrics family of stores is fast and frugal with disk.
- **Grows with you.** Three profiles share the same configuration files; moving
  from one to the next is a single setting.
- **Useful out of the box.** APM from spans, AI cost per model, sensitive data
  masked before it is stored, alerts and dashboards ready on day one.

## Profiles

| | basic | intermediate | professional |
|---|:-:|:-:|:-:|
| Traces, metrics and logs in Grafana | yes | yes | yes |
| Masking of credentials and card numbers | yes | yes | yes |
| API keys on ingestion, environment taken from the key | | yes | yes |
| APM: RED metrics and service graph from spans | | yes | yes |
| AI cost per model and service | | yes | yes |
| HTTP checks (synthetics) | | yes | yes |
| Alerts with vmalert and Alertmanager | | yes | yes |
| Kafka buffer: no data lost while a store is down | | | yes |
| Separate, horizontally scaled gateway and consumer tiers | | | yes |
| Typical size | 1 host, 1 GiB | 1 host, 2 GiB | Kubernetes, 3 nodes |

[docs/profiles.md](docs/profiles.md) explains each profile and how to choose.

## Quickstart

With Docker Compose (Docker 24 or later):

```bash
git clone https://github.com/nochaosio/nochaos.git
cd nochaos/editions/collector
make up PROFILE=basic        # or intermediate, professional
```

Open Grafana at <http://localhost:3000> (user `admin`, password from
`deploy/compose/.env`) and send telemetry to `localhost:4317` (gRPC) or
`localhost:4318` (HTTP):

```bash
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
export OTEL_SERVICE_NAME=checkout
# intermediate and professional also need an API key:
export OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer%20oma_demo000000000000000000000000000000000000000"
```

The demo key above is public. Replace it before receiving real data:
[docs/configuration.md](docs/configuration.md#api-keys).

With Kubernetes:

```bash
cp deploy/config/grafana/admin.env.example deploy/config/grafana/admin.env   # set a password
kubectl apply -k deploy/kubernetes/overlays/intermediate
```

To try Kubernetes locally, `make kind-up kind-test PROFILE=professional`
creates a kind cluster, deploys the profile and runs the end-to-end checks.

## Documentation

| | |
|---|---|
| [Getting started](docs/getting-started.md) | First run, first data, first dashboard |
| [Profiles](docs/profiles.md) | What each profile runs, sizing, moving between profiles |
| [Sending data](docs/sending-data.md) | SDKs, agents, Kubernetes, LLM applications |
| [Configuration](docs/configuration.md) | API keys, retention, privacy rules, prices, checks, alert routing |
| [Operations](docs/operations.md) | Backups, upgrades, scaling, troubleshooting |
| [Architecture](docs/architecture.md) | How data flows and why it is built this way |
| [Versioning](docs/versioning.md) | Release sets, compatibility and stability |
| [Development](docs/development.md) | Repository layout, writing a component, tests |

## Components

The collector distribution, `otelcol-oma`, contains the upstream components
listed in its [manifest](distributions/otelcol-oma/manifest.yaml) and three of
its own:

| Component | Stability | Does |
|---|---|---|
| [privacy processor](processor/privacyprocessor) | alpha | Masks or hashes e-mails, cards, phones, tokens, CPF/CNPJ and custom patterns; drops attributes |
| [genaicost processor](processor/genaicostprocessor) | alpha | Prices LLM calls from GenAI spans |
| [apikeyauth extension](extension/apikeyauthextension) | alpha | API keys for OTLP receivers, with per-key attributes and hot reload |

Each component is its own Go module with its own version, so it can be used in
any collector built with the
[OpenTelemetry Collector Builder](https://opentelemetry.io/docs/collector/custom-collector/).

## Contributing

Bug reports, documentation fixes and new components are welcome. Read
[CONTRIBUTING.md](CONTRIBUTING.md) first; security issues go through
[SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE). Grafana, VictoriaMetrics, Kafka and the other
images the deployments run keep their own licenses.
