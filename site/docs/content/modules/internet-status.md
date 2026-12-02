---
title: "Internet status"
description: "The official status of 28 outside services, read every 2 minutes and shown as the globe of the top bar."
order: 21
---

The globe in the top bar. It shows the official status of 28 outside services teams depend on (clouds, CDNs, code hosting, AI APIs, chat), so a person on call sees whether the problem is theirs or a provider's. It is the first module that is a real plugin, living outside this repository.

## At a glance

| | |
|---|---|
| Module id and flag | `internet-status`, `module.internet-status`, on by default (`flag.default: true` in its manifest) |
| Menu | none. A globe button in the top bar (`apps/portal/src/components/Shell.jsx`) |
| Portal | `apps/portal/src/components/InternetStatus.jsx`, `apps/portal/src/lib/netstatus.js` |
| API | 1 route: `GET /api/internet-status` (`?history=1` adds the day of checks). The host adds `GET /api/plugins` for operators |
| Backend code | Plugin in `apps/services/plugins/internet-status` (`plugin.yaml`, `plugin.go`, `status.go`), on the SDK in `apps/services/pkg/sdk`. Host: `apps/services/internal/api/plugins.go` |
| Processes | `api` (`apps/services/cmd/api`): the plugin is compiled in (`builtinPlugins`) |
| Background jobs | `plugin-internet-status-poll`, every 2 min, in every replica (`local: true`) |
| Stream jobs (Flink) | none |
| Storage | none. Latest results and one day of history in memory, per process |
| Open-source tools | none. It reads public status pages over HTTPS |
| Needs modules | none. Needs the capability `internet-egress` |
| Tests | Plugin repository: `plugin_test.go`, `status_test.go`, `live_test.go`. Here: `apps/services/internal/api/plugins_test.go`, `apps/portal/src/lib/netstatus.test.js`. No suite under `e2e/suites` |

## Write path

```mermaid
flowchart LR
  feeds["28 public status feeds"] --> poll["Watcher.Poll (status.go)"]
  job["Host job plugin-internet-status-poll, every 2 min"] --> poll
  poll --> parse["Parser per kind: statuspage, aws, gcp, azure, slack, gitlab"]
  parse --> mem[("Memory: latest result and 24 h of points")]
```

- The list of services and feed URLs is a constant in `status.go` (`Providers`). No user input reaches a request.
- `plugins.go` records the job the plugin schedules and `runPluginJobs` starts it: one pass at once, then one per interval. It runs in every API replica because the state is per process.
- `NewWatcher` sets 10 s per feed, 8 feeds at a time and 24 h of history; the body limit is 6 MB (`maxBody`).
- A feed that fails gives status `unknown`, with the error text.

## Read path

```mermaid
flowchart LR
  globe["InternetStatus.jsx, polls every 60 s"] --> route["GET /api/internet-status"]
  route --> chain["requireSession: sign-in, flag, role"]
  chain --> h["Plugin.status (plugin.go)"]
  h --> mem[("Watcher.Snapshot")]
  modal["Modal"] --> hist["GET /api/internet-status?history=1"]
  hist --> chain
```

- `Shell.jsx` renders the globe only when `moduleOn(me, 'internet-status')`.
- The route is mounted by `mountPlugins` with `rt.authed`, so it goes through `requireSession` like every other route. `pluginModule` maps the path to the flag and `pluginRole` maps the declared access (`read`) to the viewer role.
- `Plugin.status` answers every provider, the worst status, counts and the age of the last check. History is left out unless `history=1`.
- The portal colors the globe from the worst status (`worstOf` in `netstatus.js`).

## Data

Nothing is stored. Per provider in memory: `status` (`operational`, `degraded`, `partial_outage`, `major_outage`, `unknown`), `summary`, ongoing `incidents`, `checked_at`, `latency_ms`, `error` and `history` (one point per check, kept 24 h). History starts empty when the process starts. It holds no account data: one watcher per process, shared by every account.

## When something is down

- A status feed does not answer or answers non-200: that provider is `unknown`, never `operational` (`TestFeedErrorsAreUnknown`).
- Before the first poll ends, a provider reads `unknown` with "not checked yet".
- No `internet-egress` capability (`CAPABILITIES` env of the API): the plugin is listed as unavailable and mounts nothing (`plugins_test.go` checks this).
- Flag off: the route answers 404 and the globe is hidden. flagd unreachable: the module stays on (its default).
- The portal swallows a failed call (`.catch(() => null)`) and shows the quiet globe.
- Each API replica polls and keeps its own history, so two replicas can answer slightly different data.

## Maturity

Score: not assessed (no row in `docs/maturity.md`).

What works: the plugin passes `plugintest.Conformance`; parsers are tested with samples; the host tests cover the flag, the role and the missing capability.
What is left:
- No end-to-end suite under `e2e/suites` (seen in code).
- History is lost on every restart and differs per replica (stated in the plugin README).
- The comment at the top of `InternetStatus.jsx` still points to `internal/netstatus`, a package that no longer exists in this repository (seen in code).
- The portal component still lives in this repository; the plugin ships no UI (seen in code).

Migration to a plugin: done. It is a plugin in `apps/services/plugins/internet-status`, inside this repository (see `docs/migration/README.md`).
What blocks the next step: nothing for the backend. The portal part has no plugin contract yet: `docs/migration/README.md` lists "embedded UIs as plugin components" as an SDK gap for a later group.

## Decisions worth knowing

- A feed that fails is `unknown`, never `operational`: a status page that is down must not read as "all good" (plugin `README.md`).
- Fixed URLs in code; no user input reaches a request (plugin `status.go`).
- Plugin routes go through the same chain as every other route, so sign-in, the flag and roles come for free (`apps/services/internal/api/plugins.go`).
- Plugin jobs run in every replica; a plugin that needs one pass per cluster must take a lock in its own storage (`plugins.go`, `runPluginJobs`).
- A plugin that cannot run here (missing capability, version out of range) is listed as unavailable and mounts nothing (`plugins.go`).
