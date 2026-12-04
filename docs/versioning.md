# Versioning and releases

nochaos is released as a whole, and every part inside it also has its own
version, so a release says exactly what changed and where.

## What has a version

| Part | Where the version is | Changelog |
|---|---|---|
| The release (the tested set) | git tag `vX.Y.Z` | GitHub release notes |
| The Go module (`apps/services`) | git tag `apps/services/vX.Y.Z`, same commit as the release | GitHub release notes |
| Each plugin | `version` in `apps/services/plugins/<id>/plugin.yaml` | `CHANGELOG.md` in the same folder |
| Each Flink job | `version` (and `state`) in `apps/flink-jobs/jobs.yaml` | `apps/flink-jobs/CHANGELOG.md` |
| The plugin SDK | `apps/services/pkg/sdk/VERSION` | `apps/services/pkg/sdk/CHANGELOG.md` |
| The extension API | `extension.APIVersion` | `apps/services/pkg/sdk/CHANGELOG.md` |
| The browser SDK | `apps/sdk-browser/package.json` | `apps/sdk-browser/CHANGELOG.md` |
| Each Helm chart | `version` in `charts/<chart>/Chart.yaml` of nochaos-helm-charts | the pull request |
| The database schema | the number of the last migration | the migration file |

All follow [SemVer](https://semver.org). While a version is `0.y.z`, a minor
may break things; the changelog says how to migrate.

`scripts/versions.py` prints every version, and `scripts/versions.py check`
(run by CI) fails when a part's code changed since the last release tag and
its version did not.

## Releases

- Monthly releases, `v0.y.0`, with `v0.y.z` for fixes in between. The first
  is `v0.0.1`; betas before it are `v0.0.1-beta.N`.
- A release is a tag on `main` after the whole e2e run passed on Docker
  Compose and on kind.
- It publishes the images `ghcr.io/nochaosio/nochaos/{services,portal,flink-jobs,grafana,jaeger-ui}:X.Y.Z`
  and a release with notes and `versions.json` (every part's version and
  the tools it was tested with).
- `deploy/` installs exactly one release: the charts' `appVersion` and the
  Compose default `NOCHAOS_VERSION`. `scripts/versions.py app X.Y.Z` sets
  both (and raises the charts' patch versions) in the pull request before the
  tag; `scripts/release.sh` refuses a tag that `deploy/` does not install.
- The Go module `github.com/nochaosio/nochaos/apps/services` gets the tag
  `apps/services/vX.Y.Z` on the same commit, so nochaos-cloud pins a release
  (`require .../apps/services vX.Y.Z`) and never an untested commit of `main`.
- Each third-party tool runs one version everywhere: `make dev` (`dev/`),
  the tenant stack (`infra/charts/tenant-stack`), our images of third-party
  tools and `deploy/`. The version is in `deploy/tools/catalog.yaml` and
  `deploy/scripts/check.py` (CI, workflow Deploy) fails on any other pin, so
  an upgrade is one pull request that changes all of them.
- The Helm charts have their own SemVer (`version` in `Chart.yaml`) and are
  published to `oci://ghcr.io/nochaosio/charts` when a new chart version
  reaches `main`.

How to cut one: `scripts/versions.py app X.Y.Z` in a pull request, merge it,
then `scripts/release.sh vX.Y.Z` (checks a clean `main`, runs
`scripts/versions.py check` and that `deploy/` installs X.Y.Z, writes `versions.json`, tags `vX.Y.Z` and `apps/services/vX.Y.Z` and pushes; the
`release` workflow builds the images and the GitHub release).
