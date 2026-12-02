# Running nochaos in development

One machine, Docker Compose, no cluster. The platform and its plugins come
from this repository (plugins in `apps/services/plugins/<id>`, the SDK in
`apps/services/pkg/sdk`).

## Up and down

```sh
STREAM=1 scripts/dev.sh up        # platform, tools and stream analytics (Kafka + Flink)
scripts/dev.sh up apm,logs        # only some modules: the rest is not started and is flagged off
python3 dev/populate.py <account> <password>   # data on every menu page, and the telemetry flow lab
scripts/dev.sh status             # what is running
scripts/dev.sh logs api           # follow a service
scripts/dev.sh down               # stop, keep the data
scripts/dev.sh down --volumes     # stop and delete the data
(cd apps/flow && docker compose down)          # the telemetry flow lab is its own project
```

Front-end with hot reload, against the running API:

```sh
cd apps/portal && OOP_URL=http://localhost:18080 npx vite --port 5173 --strictPort
```

| What | Where |
|---|---|
| Portal | http://localhost:18080 (alice / alice-password-123) |
| OTLP ingestion | http://localhost:14318 (HTTP), 14317 (gRPC) |
| Mail catcher | http://localhost:18025 |
| Flink | http://localhost:18081 |
| Telemetry flow lab | http://localhost:18787 |

Compose projects: `nochaos-dev` (platform and tools) and `nochaos-flow-lab`.

## Editions

`make dev` runs the **community edition** ([editions.md](editions.md)):
one organization on the fixed stores of the sub-stack. `dev.sh` creates it
through the first run (`POST /api/setup`) with alice as its admin, the same
call the portal's "Create the admin" screen makes. Everyone else joins by
invitation (Settings, Members; the e-mail lands in the mail catcher).

```sh
scripts/dev.sh up                 # community: alice is the admin of the only organization
SEED=0 scripts/dev.sh up          # community, first run left to the portal's first screen
```

To see the first run again, start over with `scripts/dev.sh down --volumes`
(the first run needs an installation without an organization).

## What runs where, with the three layers

| Layer | In development |
|---|---|
| Platform | containers built from this repository: `api`, `portal`, `authz`, `alerter`, `mcp`, `prober`, `rum-collector`, `tenant-router` |
| Plugins | compiled into the `api` image. In-repository modules come from `apps/services`; moved plugins are downloaded by `go mod download` during the image build, at the pinned version |
| Tools | upstream images: PostgreSQL, Redis, VictoriaMetrics, VictoriaLogs, VictoriaTraces, ClickHouse, Grafana, Jaeger, Kafka, Flink, Garage, Envoy, flagd, Mailpit |

`GET /api/plugins` (admin) lists the plugins of the running API, their
version and state.

## Working on a plugin

1. Change it in `apps/services/plugins/<id>` and run its tests
   (`cd apps/services && go test ./plugins/<id>/...` includes the conformance
   suite; no platform needed).
2. `scripts/dev.sh up` rebuilds the API with it.

## Turning a plugin off

- For an account: the flag `module.<plugin id>` (flagd, `.dev/flags/`).
- For the installation: `CAPABILITIES` on the API without a capability the
  plugin requires (it is then listed as unavailable, with the reason).

## Names that did not change

The product is nochaos, on the domain `nochaos.io`. One kind of name still
carries an older one, on purpose, until its own migration: the internal
prefix `oop` (metric names, Kafka topics, Redis keys, the database,
Kubernetes namespaces, `OOP_*` variables, image names), because stored data
is keyed by it.

The product's previous name is gone everywhere, compatibility included:
configuration files say `apiVersion: nochaos.io/v1`, dashboard exports
`nochaos_dashboard`, and pages load `/sdk/nochaos.js` (`window.Nochaos`).
