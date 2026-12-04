# Upgrading

## nochaos itself

Releases are `vX.Y.Z` tags (see [versioning.md](versioning.md)), each with
its images, release notes and the version of every plugin, Flink job and SDK.

| Installed with | Upgrade |
|---|---|
| Docker Compose (`deploy/compose`) | `NOCHAOS_VERSION=X.Y.Z docker compose pull && docker compose up -d` |
| Helm | `helm upgrade nochaos oci://ghcr.io/nochaosio/charts/nochaos --version <chart version> -n nochaos` |

Database migrations run when the API starts and only move forward; Flink jobs
continue from a savepoint when their state is compatible. Read the release
notes for anything marked **breaking** before upgrading, and back up
PostgreSQL first.

## The tools underneath

nochaos is built on open-source tools (VictoriaMetrics, VictoriaLogs,
VictoriaTraces, ClickHouse, Kafka, Flink, PostgreSQL, Redis, Garage, Grafana,
Envoy, the OpenTelemetry Collector, Vector, flagd). Their versions are pinned
in two places of this repository that move together:

| Where | Used by |
|---|---|
| `dev/compose.yaml` | `make dev` and the e2e tests |
| `deploy/compose`, the charts' `values.yaml` in nochaos-helm-charts and `deploy/TOOLS.md` | Helm and Compose installations |

How a tool is upgraded:

1. Dependabot (or a person) opens the version bump, in both places, in one pull request.
2. `make dev` with the new version, then the e2e suites
   (`e2e/run.sh`) and `make stream-test` when Kafka or Flink changed.
3. The charts' end-to-end test on kind (`make kind`).
4. The next release lists the new tool versions; a tool with a data format
   change gets an upgrade note.

A tool is never upgraded only in one place: what the tests run is what users
install.
