# ADR 0004: nochaos is the community edition

Status: accepted (2026-11-26)

## Context

[ADR 0001](0001-open-core.md) made the platform open source with a managed
service on top. The platform still carried that service's behaviour and
its cluster topology, so a self-hosted install had to run all of it, or a
fork.

## Decision

- **nochaos is the community edition**: one installation serves one
  organization (users with roles invited by an admin, many environments),
  the first admin is created on the first run, there is no public sign-up,
  and one fixed stack of stores serves the organization. Technical guards
  (payload limits, rate limit, cardinality, retention) are configured by
  the installation; there are no commercial limits.
- **Other editions plug in through extension points**: the public packages
  `apps/services/pkg/edition` (`Limits`, `Provisioner`, `Catalog`,
  `Accounts`, `Admission`, `Temporary`), `pkg/bootstrap` and
  `pkg/extension`. Another edition imports this module and builds its own
  binaries with its implementations; it adds routes, jobs, screens and
  migrations through these extension points
  ([editions.md](../editions.md#extension-points)).
- **Community is the default.** `EDITION` unset means community, and a
  community process requires the fixed stores (`TENANT_BACKENDS`). This
  repository's `api`, `authz` and `rum-collector` refuse another `EDITION`.
- **The repository builds, runs and tests the community edition only**:
  Docker Compose (`make dev`, `dev/`) and the public Helm charts of
  the charts of nochaos-helm-charts (`make kind`, [ADR 0005](0005-one-repository.md)). A deployment's own manifests and topology
  live with that deployment.

## Consequences

- Every place that reads a limit asks `Limits`; the community edition and
  an edition with extensions are tested side by side (route tables
  `routes.golden` and `routes.community.golden`, contract tests in
  `internal/api` and `pkg/edition`).
- Nothing under `internal/` imports another edition's code or branches on
  the edition.
- Community code reads signals, environments and ingestion paths from
  `pkg/signals`, never from a catalog.
- The portal never decides the edition itself: the API says it in
  `/api/me` and `/api/setup`.
