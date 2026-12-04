# Running nochaos

To install nochaos for use, follow the [README](../README.md#install): Docker
Compose on one machine or Helm on Kubernetes, from released images. This
page is for contributors: the platform built from this checkout.

## Docker Compose (development)

The whole platform on one machine, built from this checkout:

```sh
make dev                    # or STREAM=1 make dev for Kafka + Flink
```

| What | Where |
|---|---|
| Portal | http://localhost:18080 (alice / alice-password-123) |
| OTLP | http://localhost:14318 (HTTP), localhost:14317 (gRPC) |
| Mail catcher | http://localhost:18025 |

`SEED=0 make dev` leaves the first run (organization and admin) to the
portal's first screen. `make dev-down` stops it; `make dev-down VOLUMES=1`
also deletes the data. Details: [development.md](development.md).

## Kubernetes on kind

The same images, installed with the Helm charts of [nochaos-helm-charts](https://github.com/nochaosio/nochaos-helm-charts) on a
one-node kind cluster:

```sh
make kind                   # cluster "nochaos", images from this checkout, charts from ../nochaos-helm-charts
make kind-down
```

`make kind` installs the chart, checks every signal end to end and leaves the
cluster running. Then reach it with
`kubectl --context kind-nochaos -n nochaos port-forward svc/nochaos-edge 18180:8080 14318:4318`
(portal on http://localhost:18180, OTLP on http://localhost:14318).
Kafka and Flink are on, as in the chart; `STREAM=0 make kind` leaves them out.

## Your own installation

Use the released images and charts: [deploy/](../deploy)
(`deploy/compose` for Docker Compose, nochaos-helm-charts for Helm). `make up`
runs that Compose stack with images built from this checkout.

## Testing

| Command | What |
|---|---|
| `make check` | Lint and unit tests (Go, portal, browser SDK, dev tools, Flink) |
| `make test-integration` | Go integration tests against throwaway PostgreSQL and Redis |
| `e2e/run.sh` | End-to-end suites against a running installation ([e2e/README.md](../e2e/README.md)) |
| `make stream-test` | Stream analytics end to end on `STREAM=1 make dev` |
