# ADR 0002: the plugin contract

Status: accepted (2026-11-24)

## Context

Modules were features of one program, told apart by a flag. Their routes,
menu items, configuration kinds, tools and jobs were declared in different
files. To evolve a module on its own (design, storage, release) it needs a
boundary the platform can check.

## Decision

- A plugin declares itself in a **manifest** (`plugin.yaml`): identity,
  version, what it requires, routes with their access, menu items,
  configuration kinds, alert kinds, MCP tools, jobs, storage, the open-source
  tools it is built on.
- A plugin reaches the platform only through `plugin.Host` (the SDK in `apps/services/pkg/sdk`).
- The platform's registry starts plugins in dependency order and refuses one
  whose code does not match its manifest: nothing of it is mounted.
- A plugin that cannot run in an installation (capability, version, required
  plugin) is **unavailable with a reason**, not an error.
- Two runtimes: **in-process** (compiled in; the default, keeps a self-hosted
  install to few processes) and **service** (its own process; for heavy or
  third-party plugins, later).
- Go has no safe dynamic loading, so in-process plugins are compiled in:
  adding one is a line in `builtinPlugins` and a pinned module version.
- The plugin id is also its feature flag (`module.<id>`) and its permission
  in access profiles.

## Consequences

- The platform enforces sign-in, flag and role for every plugin route; a
  handler never does.
- The contract is `v0` until the first plugins have moved; changes are in the
  SDK's changelog.
- Module manifests in this repository are verified against the code on every
  commit, so they cannot drift while modules wait to move.
