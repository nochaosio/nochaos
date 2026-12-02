# Getting started

nochaos (community edition) on your machine with Docker Compose, to try it
out. One organization, everything on `127.0.0.1`, nothing reachable from
outside.

## Requirements

- Docker with Compose v2.24 or newer
- Free ports 18080, 14318, 14317 and 18025
- Memory: 6 GB free for the full platform, 2 GB for the lite one (below)
- CPU: 2 cores; 4 for steady traffic

Measured on one machine (Docker 29, x86-64), with the e2e suites sending
light traffic:

| Variant | Containers | Memory | CPU | Up and healthy |
|---|---|---|---|---|
| Full (default) | 25 | 3.6 GB | 6% of one core | about 1 min, images pulled |
| Lite (`NOCHAOS_LITE=1`) | 22 | 1.2 GB | 4% of one core | about 1.5 min, images pulled |

Under load, the full variant took **about 7,000 spans per second** for 3
minutes (the services image's `loadgen`: 50 requests/s of 20 traces each,
plus host metrics and business events; 1.26 million spans, no failure)
with 4.7 GB of memory and 1 to 2 CPU cores (peaks of 2.1), most of it the
Flink TaskManager and Kafka.

The largest in the full variant: the Flink TaskManager (1.2 GB) and
JobManager (0.75 GB), Kafka (0.4 GB), Grafana (0.35 GB) and ClickHouse
(0.3 GB). The Flink memory is set with `NOCHAOS_FLINK_TASKMANAGER_MEMORY`
and `NOCHAOS_FLINK_JOBMANAGER_MEMORY` in `.env` (defaults 2560m and 1024m).

## Run

```bash
# while the images are not published: build them from a nochaos checkout
STREAM=1 ./build-images.sh

./setup.sh            # once: generates .env with this installation's secrets
docker compose up -d
```

`setup.sh` writes `.env` (mode 600) with random passwords and keys:
PostgreSQL, Redis, the S3 store, and the notification key that seals
second-factor secrets and webhook URLs. Keep `.env` with the data: without
it, `docker compose up` refuses to start, and a new notification key makes
existing second factors and channel URLs unreadable.

Then:

1. Open http://localhost:18080. While the stack starts the page shows what
   is coming up. Sign in as `admin`, password `admin`: the first sign-in asks
   for your own password before anything else.
2. Create an API key in the portal.
3. Send OpenTelemetry data to `http://localhost:14318` (OTLP HTTP) or
   `localhost:14317` (OTLP gRPC), with the key in the `Authorization`
   header.

Emails the platform sends (alerts, invitations) show up at
http://localhost:18025.

## What runs

| Part | Services |
|---|---|
| Platform | api, authz, tenant-router, portal, alerter, prober, mcp, rum-collector |
| Entry point | edge (Envoy) on :18080 and :14318 / :14317 |
| Ingest | pipeline (OpenTelemetry Collector), events-gw (Vector) |
| Storage | metrics (VictoriaMetrics), logs (VictoriaLogs), traces (VictoriaTraces), events (ClickHouse), objstore (Garage, session recordings) |
| Views | grafana, jaeger |
| Support | postgres, redis, flagd, mailpit |

| Stream analytics | kafka, flink-jobmanager, flink-taskmanager, flink-submit (`compose.stream.yaml`) |

Stream analytics are what compute SLOs (indicators, error budgets, burn
rates), grouped errors, failure patterns (retry storms, cascades), the
exact service graph (calls and errors per edge) and log patterns. They are
on by default: `setup.sh` writes `COMPOSE_FILE=compose.yaml:compose.stream.yaml`
to `.env`.

Not included: the Telemetry Flow lab. Schema changes and deployments are
off: they are not released yet.

## Lite

On a small machine, leave the stream analytics out:

```bash
NOCHAOS_LITE=1 ./setup.sh     # on a new install, or set COMPOSE_FILE=compose.yaml in .env
docker compose up -d
```

Everything else works: services, traces, logs, metrics, events, dashboards,
alerts, synthetics, frontend, AI observability. These have **no data**
without the stream: SLOs, the Errors page, failure patterns, log patterns,
and the per-edge numbers of the service graph (the map still shows who calls
whom, from the stored traces). Switch back by restoring the default
`COMPOSE_FILE` and `docker compose up -d`.

## Stop and start over

```bash
docker compose down        # stop, keep the data
docker compose down -v     # stop and delete every volume (keep .env, or run setup.sh again)
```

## Probing your own network

Synthetic probes reach public addresses only. To probe services on your
own network (a staging API on `192.168.x.x`, say), add
`NOCHAOS_PROBE_PRIVATE=true` to `.env` and `docker compose up -d` again.
Even then, probes never reach the platform's own services (its database,
cache and stores), loopback or cloud metadata addresses.

## Before you put it in front of a team

Everything listens on 127.0.0.1. To serve it to others, put a reverse
proxy with TLS in front of port 18080 (and 14318 for ingest), set
`PUBLIC_URL` and `COOKIE_SECURE: "true"` on the api, and back up the
volumes and `.env`. For a cluster with high availability, use the Helm
charts.

## For maintainers

`tenant/`, `config/` and `objstore/` are generated from the platform
repository. After a change there:

```bash
./render.sh
docker compose config -q
```
