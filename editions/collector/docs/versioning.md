# Versioning and releases

nochaos follows [Semantic Versioning](https://semver.org) and, like the
OpenTelemetry Collector, versions Go modules in sets.

## What is versioned

| What | Version source | Tag |
|---|---|---|
| Components (`processor/*`, `extension/*`) | `components` set in [versions.yaml](../versions.yaml) | `processor/privacyprocessor/v0.1.0`, one per module |
| `omactl` | `omactl` set in versions.yaml | `cmd/omactl/v0.1.0` |
| Distribution and deployments | `dist.version` in the [manifest](../distributions/otelcol-oma/manifest.yaml) | `v0.1.0` |

The distribution version is the version of the project: the collector image
`ghcr.io/nochaosio/nochaos/otelcol-oma:<version>`, the Compose file and
the Kubernetes manifests of that tag are released and tested together.

`make check-versions` fails when they drift: a component version in the
manifest different from its set, an image tag in `deploy/` different from the
distribution, or upstream collector modules on mixed versions.

## Compatibility

| nochaos | Collector core | Collector contrib | Go |
|---|---|---|---|
| 0.1.x | v0.165.0 / v1.71.0 | v0.165.1 | 1.27 |

Components follow the collector API of the version above. A collector minor
upgrade is a minor nochaos release.

## Before 1.0

While the major version is 0, a minor release may change configuration. Every
such change is listed under **Breaking changes** in the
[changelog](../CHANGELOG.md) with what to edit. Patch releases never do.

Component stability follows the
[collector definitions](https://github.com/open-telemetry/opentelemetry-collector/blob/main/docs/component-stability.md):
all components start at alpha and move to beta after a release without
configuration changes and with users in production.

## Release process

1. Update `CHANGELOG.md`: move the Unreleased entries under the new version.
2. Bump the version of the changed sets in `versions.yaml`, the components in
   the manifest, `dist.version` and the image tags in `deploy/`.
   `make check-versions` must pass.
3. Merge to `main`.
4. Tag the modules and the release:

   ```bash
   .tools/multimod tag -m <commit> -c components
   .tools/multimod tag -m <commit> -c omactl
   git tag v0.2.0 <commit>
   git push origin --tags
   ```

5. The release workflow builds the multi-architecture image, scans it, pushes
   it and creates the GitHub release with the changelog section.

Image tags are immutable. A broken release is fixed with a new patch release,
never by moving a tag.
