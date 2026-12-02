# ADR 0005: one public repository

Status: accepted (2026-12-01)

## Context

[ADR 0003](0003-software-and-topology.md) put the topology in other
repositories, so the public install recipes (the Docker Compose stack and
the Helm charts) lived in `nochaos-deploy`. In practice:

- People could not tell which repository they needed: the README of
  `nochaos` sent them to clone `nochaos-deploy`, and that one needed a
  `nochaos` checkout next to it to build the images.
- Every release meant setting the charts' `appVersion` and the Compose
  default version by hand in the other repository.
- One change often needed two pull requests (the authz `x-forwarded-for`
  header, for one), and issues were split (ClickHouse passwords).

## Decision

- Everything public is one repository. The install recipes move to
  `deploy/` (`compose/`, `helm/`, `tools/`), keep their Apache-2.0 license
  (`deploy/LICENSE`) and hold no product code.
- One release installs itself: `scripts/versions.py app X.Y.Z` sets the
  version `deploy/` installs, and `scripts/release.sh` refuses a tag it does
  not match.
- The Helm charts keep their own SemVer and are published as OCI artifacts
  to `oci://ghcr.io/nochaosio/charts` when a new chart version reaches
  `main`.
- `nochaos-deploy` is archived with a pointer here, like
  `nochaos-helm-charts`. A separate `nochaos-charts` repository may come
  back later, only to version and publish the charts on their own.
  (Update, 2026-12-01: `nochaos-deploy` was then deleted. Its open issues
  were moved here first, #42 to #48.)
- The software still does not know its topology: nothing in `apps/` reads
  `deploy/`.

## Consequences

- One clone, one pull request, one issue tracker, one CI.
- `helm install` takes an `oci://` reference instead of `helm repo add`.
  The old `https://nochaosio.github.io/nochaos-deploy` index went away with
  the repository: install from `oci://ghcr.io/nochaosio/charts`.
- The private `nochaos-cloud` is unchanged: it pins a release of this
  repository (the Go module tag `apps/services/vX.Y.Z`, docs/versioning.md).
