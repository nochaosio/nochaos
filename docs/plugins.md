# Plugins and the SDK

Every menu item belongs to a plugin: one job each, with its own routes, data,
tests and version. Plugins live in this repository, one folder each, and talk
to the platform only through the SDK.

```
apps/services/plugins/<id>/
  plugin.yaml     what it serves, needs and adds (routes, flag, menu, kinds, tools), and its version
  CHANGELOG.md    what changed in each version
  *.go            the code (for plugins already behind the contract)
  *_test.go       unit tests and the conformance test
apps/services/pkg/sdk/
  plugin/         the interfaces a plugin implements and the Host it receives
  manifest/       plugin.yaml: parsing and validation
  plugintest/     Conformance(t, plugin): what every plugin must pass
  VERSION         the SDK's own version
```

## Change a plugin

1. Change the code in `apps/services/plugins/<id>` and run its tests:
   `cd apps/services && go test ./plugins/<id>/...` (the conformance test
   included, no platform needed).
2. See it running: `make dev` rebuilds the API with it.
3. Raise `version` in its `plugin.yaml` (SemVer: a new route or field is a
   minor, a breaking change is a major) and add the entry to its
   `CHANGELOG.md`. CI refuses a change to a plugin's code without a new
   version (`scripts/versions.py check`).

A module still inside the platform has only its `plugin.yaml` there;
the manifest test keeps it equal to the code. It moves into its folder when it
uses only `plugin.Host` (see `docs/adr/0002-plugin-contract.md`).

## Change the SDK

The SDK is the contract, so it changes carefully:

- Add, do not change: a new `Host` method or manifest field is a minor
  version; removing or changing one is a major and needs every plugin
  updated in the same pull request.
- Raise `apps/services/pkg/sdk/VERSION`, write the entry in
  `apps/services/pkg/sdk/CHANGELOG.md`, and run every plugin's tests:
  `go test ./pkg/sdk/... ./plugins/...`.
- `extension` (what an edition plugs in) follows the same rule, with its
  version in `extension.APIVersion`.

The SDK is Apache-2.0 so a plugin can carry any license; the rest of the
repository is AGPL-3.0.

## Turn a plugin off

- For the organization: the flag `module.<id>` (flagd; `.dev/flags/` in `make dev`).
- For the installation: `CAPABILITIES` without one the plugin requires; it is
  then listed as unavailable, with the reason.
