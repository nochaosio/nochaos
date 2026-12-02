# Repositories

nochaos is split by who may see it. Everything public is one repository,
so a change and how it is installed land in the same pull request
([ADR 0005](adr/0005-one-repository.md)).

| Repository | Public | What it holds | Changes when |
|---|---|---|---|
| [`nochaos`](https://github.com/nochaosio/nochaos) | yes, AGPL-3.0 (`deploy/` Apache-2.0) | The product: the platform (sign-in, members, permissions, flags, configuration as code, portal shell, plugin host), every plugin, the Flink jobs, the plugin SDK, the browser SDK, `make dev`, the e2e tests; and how to install it (`deploy/`: Docker Compose, the Helm charts, the catalog of tools with their pinned versions) | A feature, a fix, a release, a tool upgrade |
| `nochaos-cloud` | no | The managed service, built on top of `nochaos` at a pinned revision | Something only the hosted service has |

Rules that keep the split honest:

- **One code base.** The managed service is `nochaos` plus extensions, never a
  fork. It takes a new community version by moving one pin.
- **The software does not know its topology.** Code is the same on a laptop
  and on a large cluster; how many machines and which tools are wired where
  lives in `deploy/`, never in `apps/`.
- **Nothing hosted-only in public code.** A feature a self-hosted user would
  miss belongs in `nochaos`; something that only makes sense for a hosted
  service (and its tests) stays private.

## Inside `nochaos`

| Path | What |
|---|---|
| `apps/services` | Go services (api, authz, tenant-router, alerter, prober, mcp, rum-collector) and `nochaos-admin` |
| `apps/services/plugins/<id>` | One folder per plugin: manifest, code, tests, changelog |
| `apps/services/pkg` | The public Go packages: `sdk` (the plugin contract), `extension`, `edition`, `bootstrap`, `signals` |
| `apps/portal` | The web portal (React) |
| `apps/flink-jobs` | The stream jobs (Java, one jar) |
| `apps/sdk-browser` | The browser SDK (Apache-2.0) |
| `dev/`, `scripts/dev.sh` | `make dev`: the whole platform in Docker Compose, built from source |
| `deploy/` | How people install it: `compose/` (Docker Compose), `helm/` (the charts), `tools/` (the catalog) |
| `e2e/` | End-to-end tests against any installation |
| `docs/` | These pages |
