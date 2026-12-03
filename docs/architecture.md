# Architecture

How nochaos is built: the parts, how telemetry flows through them and where
each kind of data is kept. Decisions and their reasons: [adr/](adr/) and
[decisions.md](decisions.md).

## Principles

1. **The tenant never comes from the client.** The organization and the
   environment come from the API key, checked at the edge; any tenant header
   or attribute a client sends is overwritten.
2. **Losing a query is acceptable, losing accepted data is not.** A 2xx from
   the ingestion endpoint means the data was taken in.
3. **Open standards at the door:** OTLP (gRPC and HTTP) for traces, metrics
   and logs; JSON over HTTP for events; the browser SDK for sessions.
4. **Best open-source tool per signal**, with nochaos as the layer above
   them: the portal, alerts, correlation and the plugins.
5. **The software does not know its topology.** The same code runs in Docker
   Compose and on Kubernetes; how it is wired lives in `dev/` and in
   `deploy/`.

## Parts

| Part | What it does |
|---|---|
| `edge` (Envoy) | The one entry point: portal and API on one port, OTLP and events on the ingestion ports. Calls `authz` for every ingestion request |
| `authz` | Validates the API key (Redis, with a local cache), adds the organization and environment, applies payload and rate guards |
| `pipeline` (OpenTelemetry Collector) | Receives OTLP, generates RED metrics from spans (spanmetrics), batches and sends to `tenant-router` (or to Kafka with stream analytics on) |
| `events-gw` (Vector) | Receives NDJSON business events |
| `tenant-router` | Applies the organization's privacy rules (masking) and writes each signal into its store |
| `rum-collector` | Browser sessions and Web Vitals from the browser SDK |
| `api` | The portal's backend and the public API: sign-in, members, environments, keys, every query, alerts, SLOs, dashboards, configuration as code, plugins, background jobs, database migrations |
| `alerter`, `prober` | Alert evaluation every minute; synthetic probes |
| `mcp` | Model Context Protocol server for AI assistants |
| `portal` | The web app (React), served by nginx |
| Kafka + Flink (optional, `STREAM=1`) | Stream analytics: log patterns, anomalies, service map aggregates, schema changes, live ingest rates |
| `data-export` (with Kafka) | Copies each organization's logs, metrics, spans and events to its own S3 bucket, in its own consumer group ([data-export.md](data-export.md)) |

## Where data lives

| Data | Store |
|---|---|
| Metrics, including RED from spans | VictoriaMetrics |
| Traces | VictoriaTraces (search in the portal and Jaeger UI) |
| Logs | VictoriaLogs |
| Events | ClickHouse |
| Session recordings | Garage (S3); their index in PostgreSQL |
| A copy for the organization (optional) | Its own S3 bucket, `logs/`, `metrics/`, `spans/`, `events/` ([data-export.md](data-export.md)) |
| Organization, members, keys, rules, dashboards, stream aggregates | PostgreSQL |
| Keys cache, live counters, sessions | Redis |
| Feature flags (`module.<plugin>`) | flagd |

Grafana is embedded for ad-hoc exploration over the same stores.

## Data flow

```mermaid
flowchart LR
  app[App: OTel SDK, Collector, browser SDK] -->|OTLP, events, sessions| edge[edge: Envoy]
  edge -->|ext_authz| authz[authz]
  authz --- redis[(Redis)]
  edge --> pipeline[pipeline: OTel Collector]
  edge --> eventsgw[events-gw: Vector]
  edge --> rum[rum-collector]
  pipeline -->|STREAM=1| kafka[(Kafka)]
  kafka --> flink[Flink jobs] --> pg[(PostgreSQL)]
  kafka -->|own consumer group| dexp[data-export] --> ubucket[(the organization's bucket)]
  pipeline --> router[tenant-router]
  eventsgw --> router
  router --> stores[(VictoriaMetrics, VictoriaTraces, VictoriaLogs, ClickHouse)]
  rum --> garage[(Garage)]
  portal[portal] --> api[api]
  api --> stores
  api --> pg
  api --> redis
```

## Organization, members and environments

One installation serves one organization, created on the first run with its
admin. Members join by invitation with a role (`owner`, `admin`, `member`,
`viewer`), optionally with two-factor authentication. Environments
(`production`, `staging`...) split the data of one organization: every API
key belongs to one environment, so the environment of the data comes from the
key, not from the code that sends it.

## Plugins and editions

Every menu item belongs to a plugin with a manifest, a flag and its own
version ([plugins.md](plugins.md)). The platform also exposes extension
points (`apps/services/pkg/extension`, `pkg/edition`, and the portal's
`src/extensions`) through which another edition can add routes, jobs and
screens on top of the same code without forking it. The community edition
leaves them empty.

## Go layers

`apps/services` is one Go module with one binary per folder in `cmd/`.
`cmd/<binary>/main.go` only reads configuration and wires dependencies
(`pkg/bootstrap`); the logic is in `internal/<package>`, the plugins in
`plugins/<id>`, and the packages other code may import in `pkg/`. An
architecture test (`internal/archtest`) keeps plugins away from the
platform's internals.
