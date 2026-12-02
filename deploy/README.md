# deploy

How to run **nochaos**: the Docker Compose stack, the Helm charts of the
community edition, and the catalog of the open-source tools it is built on.
Everything here only consumes the released images of this repository
(`ghcr.io/nochaosio/nochaos/*`), at the version of the release.

| Path | What it is |
|---|---|
| [compose/](compose) | One machine, Docker Compose: `./setup.sh && docker compose up -d` |
| [helm/](helm) | Kubernetes: the `nochaos` chart and the three charts it is made of |
| [tools/catalog.yaml](tools/catalog.yaml), [TOOLS.md](TOOLS.md) | The open-source tools nochaos runs, with licenses and versions |
| [scripts/](scripts) | Chart checks and the end-to-end run on kind |
| [ci/](ci) | chart-testing configuration (`ct lint`, `ct install`) |

## Software on one side, machines on the other

- **The software** (the platform and its plugins, `apps/`) does not know
  where it runs. It is the same code on a laptop and on a large cluster.
- **The topology** (how many machines, which tools, how they are wired) lives
  in `deploy/`, and holds no product code.

So improving the product and scaling an installation stay separate jobs,
in one repository, released together.

## Profiles

| Profile | For | How it runs | Status |
|---|---|---|---|
| Compose | Trying it out, one person or a small team | One machine, [Docker Compose](compose) | ready |
| Kubernetes | A company self-hosting at volume | The [Helm charts](#helm-charts) below | ready, e2e on kind |
| `single` | One machine, low volume, fewest tools | One binary + ClickHouse + PostgreSQL | planned, see [below](#planned-the-single-profile) |
| cloud | The managed service | Operated by the nochaos team | not in this repository |

## Helm charts

The **community edition** on Kubernetes: one installation serves one
organization, with the admin made on the first run, and one fixed set of
stores. No sign-up, plans or billing: those belong to the managed service and
are not in these charts. [Helm](https://helm.sh) 3.8 or newer.

The charts are published as OCI artifacts in GHCR
(`oci://ghcr.io/nochaosio/charts`). The whole community edition in one
release:

```sh
helm install nochaos oci://ghcr.io/nochaosio/charts/nochaos -n nochaos --create-namespace
kubectl -n nochaos port-forward svc/nochaos-edge 8080:8080 4318:4318
```

Every pod of the charts meets the Kubernetes Pod Security **restricted**
profile; enforce it on the namespace:

```sh
kubectl label ns nochaos pod-security.kubernetes.io/enforce=restricted
```

Open http://localhost:8080 and sign in as `admin`, password `admin`; the first
sign-in asks for your own password. Then create an API key in Settings and send OTLP to
`http://localhost:4318` with `Authorization: Bearer <key>`.

| Chart | What it runs |
|---|---|
| [nochaos](helm/nochaos) | Everything below in one release |
| [nochaos-platform](helm/nochaos-platform) | API, portal, ingestion edge (Envoy + authz), telemetry pipeline (OpenTelemetry Collector), events gateway (Vector), tenant-router, alerter, prober, MCP server, RUM collector, flagd, PostgreSQL, Redis, Garage, Mailpit |
| [nochaos-stores](helm/nochaos-stores) | VictoriaMetrics, VictoriaLogs, VictoriaTraces, ClickHouse, Grafana, Jaeger UI |
| [nochaos-stream](helm/nochaos-stream) | Kafka and a Flink session cluster with the nochaos jobs: SLOs, grouped errors, failure patterns, log patterns, the exact service graph (on by default) |

The charts find each other by name: every object is `<prefix>-<component>`,
where the prefix is the release name (or `global.prefix`). Installing them
separately works the same way when the releases share the prefix and the
namespace:

```sh
helm install nochaos oci://ghcr.io/nochaosio/charts/nochaos-stores -n nochaos
helm install nochaos-app oci://ghcr.io/nochaosio/charts/nochaos-platform -n nochaos --set global.prefix=nochaos
```

### What runs

```
             :8080 portal + API             :4318 OTLP HTTP/gRPC, events, RUM
                    |                                  |
                    +------------- edge (Envoy) -------+---- authz (API keys, rate limit)
                    |                                  |
          portal, api, mcp            pipeline (OTel Collector, RED metrics), events-gw, rum-collector
                    |                                  |
     PostgreSQL, Redis, flagd, Garage           tenant-router
                    |                                  |
                    +---- metrics, logs, traces, events (ClickHouse), Grafana, Jaeger UI
                                               |
                          optional: Kafka -> Flink (usage, trace analytics, log patterns, schema drift)
```

### Modules

Every product module can be switched off with `platform.modules.<name>=false`:
the portal hides it (flagd) and its workload is not started. `alerts` runs
the alerter, `synthetics` the prober, `mcp` the MCP server, `rum`/`replay`
the RUM collector and Garage, `events` the events gateway.

### Production notes

- Set `global.publicURL` and `global.ingestURL` to the URLs people use, and
  `platform.ingress.enabled=true` with two hosts (portal and ingest). Behind
  an ingress controller set `platform.edge.trustedHops=1`.
- Point `platform.smtp.*` at a real relay; without it e-mails stay in Mailpit.
- Secrets (database, Redis, notification key, S3 keys) are generated on
  install and kept on upgrades, in `<prefix>-secrets` (kept on uninstall).
- External PostgreSQL, Redis and S3: `platform.postgresql.enabled=false` with
  `platform.externalDatabase.url`, and the same for `redis` and `garage`.
- Grafana installs its datasource plugins and the Jaeger UI downloads its
  assets on start: both need egress to grafana.com and github.com.

## Planned: the single profile

One machine, low volume, the fewest tools:

```
one binary (platform + plugins, every component in one process)
  + ClickHouse   metrics, logs, traces and events in one store
  + PostgreSQL   accounts, configuration, plugin state
  + local disk   session recordings
```

No Kafka, no Flink. It depends on work in the platform:

| Needed | Why |
|---|---|
| A single-process mode (every component in one binary) | Today the platform is several services |
| An in-memory ingestion queue | Today ingestion goes through Kafka |
| ClickHouse as the store of every signal | It has to become a driver of the platform |
| In-process aggregation | Usage, SLOs, log patterns and the service graph run on Flink today |

Sizing will be published with a load test, never as a guess. Until then the
[Compose stack](compose) is the one-machine install.

## Capabilities

A profile does not run every tool, so it does not offer everything. Each
installation tells the platform which **capabilities** it has, and each plugin
declares the ones it needs. A plugin whose capabilities are missing shows as
unavailable in that installation, with the reason, instead of failing.

| Capability | Provided by | single (planned) | Compose, Kubernetes | cloud |
|---|---|---|---|---|
| `metrics-store` | VictoriaMetrics, or ClickHouse in `single` | yes | yes | yes |
| `logs-store` | VictoriaLogs, or ClickHouse in `single` | yes | yes | yes |
| `traces-store` | VictoriaTraces, or ClickHouse in `single` | yes | yes | yes |
| `events-store` | ClickHouse | yes | yes | yes |
| `object-store` | Garage or any S3, or local disk in `single` | yes | yes | yes |
| `stream-aggregation` | Apache Flink, or in-process aggregation in `single` | partial | optional | yes |
| `internet-egress` | The network (the platform can reach the internet) | operator's choice | operator's choice | yes |

"partial" is the honest word for `single`: aggregations that need Flink today
(usage, quotas, SLOs, log patterns, the service graph) need an in-process
version before they work there.

## Tools

nochaos is a layer above open-source tools, and says which. The full list,
with licenses, versions and which plugins use each one: **[TOOLS.md](TOOLS.md)**
(generated from [tools/catalog.yaml](tools/catalog.yaml)).

## Development

From the root of the repository:

```sh
make deploy-check                # tool catalog, TOOLS.md, every chart linted and rendered
deploy/scripts/check.py --write  # regenerate TOOLS.md after editing tools/catalog.yaml
make kind                        # kind: images from this checkout, install, first run, traffic, every signal read back
make kind STREAM=0               # the same, without Kafka + Flink
CHART=oci://ghcr.io/nochaosio/charts/nochaos deploy/scripts/e2e.sh   # a published chart
deploy/compose/test.sh           # static checks of the Compose stack
```

Releases: the images and the default version of `compose/` and of the
charts' `appVersion` move together with `scripts/versions.py app X.Y.Z`
(see [docs/versioning.md](../docs/versioning.md)). A chart is published to
GHCR when its `version` in `Chart.yaml` is new and the change reaches `main`.

## License

Everything under `deploy/` is Apache-2.0 ([LICENSE](LICENSE)), so the
recipes can be copied into any infrastructure repository. The platform
itself is AGPL-3.0.
