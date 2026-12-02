# Getting started

This guide runs the intermediate profile on your machine with Docker Compose,
sends telemetry to it and looks at the result. It takes about ten minutes.

## Requirements

- Docker 24 or later with the Compose plugin
- `make`, `git`, `curl`
- 4 GiB of free memory

## 1. Start the stack

```bash
git clone https://github.com/nochaosio/nochaos.git
cd nochaos/editions/collector
make up PROFILE=intermediate
```

The first run builds the collector image, which takes a few minutes.
`make up` creates `deploy/compose/.env` from
[.env.example](../deploy/compose/.env.example); edit it to change the Grafana
password, the retention or the published ports, then run `make up` again.

## 2. Send telemetry

The intermediate profile requires an API key. The repository ships a public
demo key so you can try it right away:

```
oma_demo000000000000000000000000000000000000000
```

Send synthetic traces, logs and metrics with `telemetrygen`:

```bash
KEY=oma_demo000000000000000000000000000000000000000
docker run --rm --network host ghcr.io/open-telemetry/opentelemetry-collector-contrib/telemetrygen:v0.165.0 \
  traces --otlp-insecure --otlp-endpoint 127.0.0.1:4317 --service checkout \
  --otlp-header "Authorization=\"Bearer $KEY\"" --rate 5 --duration 2m
```

Or point an application instrumented with an OpenTelemetry SDK at it:

```bash
export OTEL_SERVICE_NAME=checkout
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
export OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer%20oma_demo000000000000000000000000000000000000000"
```

## 3. Look at it

Open <http://localhost:3000> and sign in as `admin` with the password from
`deploy/compose/.env`. The home dashboard lists every service with its request
rate, error rate and p95 latency. The dashboards menu has APM, AI cost, Logs,
HTTP checks and Pipeline health. Explore has the three datasources: Metrics
(PromQL and MetricsQL), Logs (LogsQL) and Traces.

## 4. Check everything works

```bash
make smoke PROFILE=intermediate
```

This sends a known set of telemetry and reads it back through Grafana: traces,
logs with a masked card number, metrics, RED metrics, AI cost and the
environment taken from the API key.

## 5. Before real data

- Create your own API keys and remove the demo key:
  [configuration](configuration.md#api-keys).
- Set a strong Grafana password.
- Decide retention per signal: [configuration](configuration.md#retention).
- Put TLS in front of the collector if it is reachable from the internet:
  [operations](operations.md#exposing-the-collector).

## Stopping

```bash
make down    # stops the stack and removes its volumes
```

To stop without losing data, run `docker compose stop` in `deploy/compose`.
