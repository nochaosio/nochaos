# Contributing

Thanks for helping. This guide covers the tools you need, how the repository
is laid out, how to run and test it, and what a pull request should look
like. How the system is built is in [docs/architecture.md](docs/architecture.md).

## Prerequisites

| Tool | Used for |
|---|---|
| Go 1.27 (version in `apps/services/go.mod`) | Go services and their tests |
| Node.js 26 and npm | portal, browser SDK, smoke tests |
| Docker | `make dev`, integration tests, Flink tests (Maven runs in a container) |
| Python 3, curl, jq, git | scripts and `make dev` |
| kind, kubectl, helm | only for `make kind` (the Helm charts, cloned next to this repository: `git clone https://github.com/nochaosio/nochaos-helm-charts ../nochaos-helm-charts`) |

If your
Go comes from mise without a default version, prefix commands with
`mise exec go@1.27 --`.

## Repository layout

| Path | What |
|---|---|
| `apps/services/` | Go module with every service: one binary per `cmd/` folder, logic in `internal/` |
| `apps/portal/` | React and Vite portal |
| `apps/sdk-browser/` | TypeScript browser SDK |
| `apps/flink-jobs/` | Java Flink jobs |
| `apps/flow/` | Telemetry Flow lab (Java, vanilla JS UI), optional module `flow` |
| `infra/charts/tenant-stack/` | Helm chart of the stores, rendered into Compose by `make dev` |
| `infra/flags/` | Module flags (flagd), read by `make dev` and `nochaos-admin` |
| `infra/images/` | Our images of third-party tools, and `builds.yaml`, the list of our image builds |
| `dev/` | `make dev` Compose environment |
| `deploy/` | How people install it (Apache-2.0): `compose/` (Docker Compose), `helm/` (the charts), the tools catalog |
| `scripts/` | Helpers called by the Makefile |
| `tests/` | `make dev` end to end, stream and portal smoke tests |
| `docs/` | Contributor documentation |

## Make targets

`make help` lists everything. The main ones:

| Target | What it does |
|---|---|
| `make check` | Everything that runs without a cluster: `lint` and `test` |
| `make lint` | gofmt, `go vet` (also with the `integration` tag), shell syntax |
| `make test` | Unit tests: Go (with the architecture test), portal (Vitest), `dev/` Python, Flink (Maven in Docker) |
| `make test-integration` | Go integration tests against throwaway PostgreSQL and Redis containers |
| `make dev` | Compose environment with only what `MODULES` need (default all); `STREAM=1` adds Kafka and Flink |
| `make dev-status`, `make dev-logs` | State and logs of `make dev` (`SERVICE=api` for one) |
| `make dev-watch` | Rebuild and restart a Go service or the portal when its code changes |
| `make dev-portal` | Portal with hot reload on `:5173` against `make dev` (or `OOP_URL`) |
| `make dev-demo` | A page recorded by the browser SDK on `:18090` (needs `make dev`) |
| `make dev-test` | `make dev` end to end: every module, then a logs-only sub-stack |
| `make portal-smoke` | Every portal screen in 3 themes, phone viewport and keyboard shortcuts (needs `make dev`) |
| `make stream-test` | Stream analytics end to end on `make dev STREAM=1`: exact counts, crash and replay |
| `make dev-down` | Stop `make dev` (`VOLUMES=1` also deletes its data and `.dev/`) |
| `make kind`, `make kind-down` | The community edition on a one-node kind cluster with the Helm charts of `../nochaos-helm-charts`, or GHCR when there is no checkout (`STREAM=0` without Kafka + Flink, `BUILD=1` rebuilds the images) |
| `make up`, `make down` | The Compose stack people install (`deploy/compose`), with images built from this checkout |
| `make deploy-check` | `deploy/`: tools catalog, every chart linted and rendered, the Compose stack's static checks |
| `make catalog`, `make catalog-check` | Check the module catalog and rewrite, or check, its generated pages |

## Running tests

Unit tests, no cluster and no database:

```bash
make check
# or one part
cd apps/services && go test ./...
cd apps/portal && npx vitest run
cd apps/sdk-browser && npm test
```

Integration tests run Go tests with the `integration` build tag against
PostgreSQL and Redis containers that `make test-integration` starts (and
reuses) on ports 55432 and 56379:

```bash
make test-integration
```

To run a single integration test, with those containers up:

```bash
cd apps/services
DATABASE_URL=postgres://postgres:it@127.0.0.1:55432/oop REDIS_ADDR=127.0.0.1:56379 \
  go test -count=1 -tags integration ./internal/api -run TestName
```

## Local environment

Most work happens in `make dev`: the real ingestion path (Envoy, `authz`,
collector, `tenant-router`) and the real stores, in Docker Compose. `make
kind` runs the same images on Kubernetes with the Helm charts of
`../nochaos-helm-charts`, and `make up` the Compose stack people install
(`deploy/compose`). URLs and details: [docs/running.md](docs/running.md).

| You change | Loop |
|---|---|
| Go code | `make check`, `make test-integration`, then `make dev` and `make dev-watch` to try it |
| Portal | `make dev-portal` against `make dev` |
| Flink jobs | `make test`, then `make stream-test` |
| The store chart or `dev/` | `make dev`, `make dev-test`; `make kind BUILD=1` when the Helm charts (nochaos-helm-charts) change too |
| `deploy/` | `make deploy-check`, then `make up` (Compose) or `make kind` (Helm) |
| A product module | Keep it behind its flag while it is unfinished |

## Before opening a pull request

```bash
make check             # lint and unit tests, including the layer test
make test-integration  # when you touch the database, the API or a service
make dev-test          # when you touch the ingestion path, a module or make dev
make stream-test       # when you touch the Flink jobs or the stream path
make kind BUILD=1      # when you touch how it runs on Kubernetes
```

## Code style

- Go: `gofmt` (enforced by `make lint`) and `goimports` grouping. Keep
  `cmd/*/main.go` to wiring; logic goes to `internal/`. Respect the layers
  checked by `internal/archtest`; a new package must be added to its table.
- Portal: logic that can be tested goes to `src/lib/` with a `*.test.js`
  next to it; screens stay thin.
- Code, comments, error messages, UI text and docs are in English.
- Comments explain why the code is the way it is. No history in comments
  ("changed on ...", "used to ..."): that belongs in the commit message.
- Never use the middle dot (U+00B7) as a separator in any text a user reads
  (UI, emails, docs, commit messages). Use a comma, a colon or a sentence.
- Every change comes with tests. A new API route needs a unit test and, when
  it touches the database, an integration test (`*_integration_test.go`).
- Never commit secrets. `.env.local` and `.dev/` are ignored.
- Changes that span code and how it is installed (Compose in `dev/`,
  `deploy/compose`, and the charts in nochaos-helm-charts through its own pull request) change all of them in
  the same pull request.
- Third-party versions are pinned in `dev/compose.yaml`, the store chart and
  `deploy/`; they move together ([docs/upgrading.md](docs/upgrading.md)).
- Never edit a database migration that has been applied; add a new one.

## Pull requests

1. Branch from `main` and keep the change focused on one thing.
2. Run the checks above that apply.
3. Open the pull request against `main`. Describe what changes and why, how
   you tested it, and anything a reviewer should look at closely. Link the
   issue it closes.
4. CI runs static analysis (Semgrep, Trivy, actionlint) and the Go, portal and
   Flink tests of the parts you touched. It must be green before review.
5. Update the docs in `docs/` when behaviour changes, and add an entry to
   [docs/decisions.md](docs/decisions.md) for a decision others should know
   the reason for.

## Commit messages

Use `type(scope): subject`, in the imperative, lowercase, without a trailing
period:

```
fix(authz): split the rate limit across live replicas
feat(rum): read-only users keep their session recordings
build(deps): update every ecosystem
```

Common types: `feat`, `fix`, `perf`, `refactor`, `test`,
`docs`, `style`, `build`, `chore`. The scope is the component (`api`,
`authz`, `portal`, `stream`, `ingest`, `tenant-stack`, ...); omit
it for repository-wide changes. Use the body to explain why.

## Reporting security issues

Do not open a public issue. Follow [SECURITY.md](SECURITY.md).
