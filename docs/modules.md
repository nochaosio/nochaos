# Product modules

Every optional part of the product is a module behind a feature flag
(`module.<name>` in `infra/flags/modules.flagd.json`, evaluated
per account by flagd through OpenFeature). Core screens (overview, get
started, environments, API keys, members, privacy, appearance, usage and
billing) have no flag.

| Module | What it is | Portal pages | API routes | Default |
| --- | --- | --- | --- | --- |
| apm | services, service map, traces, errors, deployments, failure patterns, Jaeger | `/services`, `/service-map`, `/traces`, `/errors`, `/deployments`, `/failure-patterns` | `/api/red/`, `/api/traces/`, `/api/servicemap`, `/api/errors`, `/api/servicegraph`, `/api/deployments`, `/api/failure-patterns`, `/jaeger/` | on |
| infrastructure | hosts and Kubernetes | `/infrastructure/hosts`, `/infrastructure/kubernetes` | `/api/infra/` | on |
| logs | log explorer and log patterns | `/logs`, `/log-patterns` | `/api/logs/patterns`, `/api/query/logs` | on |
| metrics | metrics explorer and dashboards | `/metrics`, `/dashboards` | `/api/query/metrics` | on |
| events | event explorer (ClickHouse) | `/events` | `/api/events` | on |
| alerts | alert rules, heartbeats, notification channels | `/alerts`, `/heartbeats`, `/notifications` | `/api/alerts`, `/api/heartbeats`, `/api/notification-channels` | on |
| slo | objectives, error budgets, burn rates | `/slos` | `/api/slos` | on |
| rum | Web Vitals, pages and sessions | `/rum`, `/sessions` | `/api/rum/`, `/api/sessions` | on |
| replay | playback of a recorded session (inside `/sessions/:id`) | none of its own | `/api/sessions/:id/events`, `/chunks/`, `/share` | on |
| schema | attribute drift and semantic convention checks | `/schema` | `/api/schema/` | off |
| synthetics | HTTP, TCP, ICMP and DNS probes (cmd/prober) | `/probes`, `/probe-modules` | `/api/probes`, `/api/probe-modules` | on (fails closed) |
| llm | cost, tokens, latency and agent runs of LLM calls | `/llm`, `/llm-runs`, `/llm-prices` | `/api/llm/` | on (fails closed) |
| mcp | MCP server keys (cmd/mcp) | `/ai` | `/api/mcp/` | off, per account |
| flow | Telemetry Flow lab (docs/flow.md) | `/flow` | `/flow/` | off |
| templates | dashboard templates, variables, JSON import and export, TV mode (docs/gaps.md) | `/dashboard-templates` | `/api/dashboard-tools/` | off, tester and demo accounts |
| analytics | `funnel()`, `percentage()`, `filter()` and `COMPARE WITH` in the query language, funnel builder | `/funnels` | `/api/funnels` (needs events) | off, tester and demo accounts |
| anomalies | rule-free anomalies on every service's RED metrics | `/anomalies` | `/api/anomalies` (needs apm) | off, tester and demo accounts |
| incidents | incidents with severity, status, commander, timeline, linked alerts | `/incidents` | `/api/incidents` | off, tester and demo accounts |
| catalog | service catalog and production-readiness scorecard | `/catalog` | `/api/catalog` | off, tester and demo accounts |
| notebooks | markdown and live query cells | `/notebooks` | `/api/notebooks` | off, tester and demo accounts |

"Fails closed": with flagd unreachable the module is off (`offByDefault` in
`apps/services/internal/features/features.go`, `OFF_BY_DEFAULT` in
`apps/portal/src/lib/features.js`). The others fail open.

## What "off" means

- **API.** Every route the module owns answers `404 this module is turned off
  for this account`, for every method and before any role check (a viewer
  gets the same 404 as an owner). Routes that read a second module's data
  need both on: a trace's logs (`/api/traces/:id/logs`) need logs, its
  metrics (`/api/traces/:id/metrics`) need metrics, a service's log lines
  (`/api/red/services/:name/logs`) need logs. The map is `moduleRoutes` and
  `alsoNeeds` in `internal/api/auth_modules.go`.
- **Portal.** The module's menu entries, command palette entries and
  overview cards disappear; its routes show "This feature is not turned on
  for this account" (`Gate` in `App.jsx`). Pages of other modules drop what
  points at it: links to its pages go through `ModuleLink`
  (`components/ui.jsx`), which hides button links and keeps the text of text
  links, and calls to its API are not made (`useModuleOn`). Examples: the
  service page loses its Logs tab without logs and its dashboard tab without
  metrics; a trace loses the Logs and Metrics tabs and the Log explorer
  button; the SLO editor stops suggesting services without APM; the alert
  editor only offers the kinds whose module is on; a probe page loses its
  alerts card without alerts; a session page plays nothing without replay.
- **Alerter.** A rule runs only while the alerts module and the module its
  kind reads are on (`cmd/alerter/modules.go`): apm, metrics, logs, events,
  rum, probe (synthetics), llm and slo rules stop evaluating and notifying when
  their module is turned off; heartbeats need alerts only. The rule keeps its
  last state and resumes when the module comes back.
- **Prober.** Probes of an account with synthetics off are not run
  (`cmd/prober`).

## Adding a route or a page

- A new API route behind a session must be mapped to a module in
  `moduleRoutes` or listed as core in `routeModules`
  (`internal/api/auth_modules_matrix_test.go`); `TestEveryAuthedRouteIsClassified`
  fails otherwise.
- A new portal route must be in `MODULE_PATHS` and wrapped in
  `<Gate path="...">` with its own path, or be listed in `CORE_PATHS`;
  `src/lib/modules.test.js` fails otherwise. It also checks that every menu
  entry has a route, that every module but replay has a menu entry, that the
  module lists of the portal and the API (and which fail closed) are the
  same, and that a page of one module never links to another module with a
  plain `<Link>` or `navigate()`: use `ModuleLink`, or mark a line checked
  by hand with `module-checked`.
- A new screen must pass `e2e/suites/ui/responsive.mjs`
  (no horizontal scroll of the page or of `#main` at 390 px).

## Tests

The matrix tests prove the gating for every module at once:

- Go, `internal/api/auth_modules_matrix_test.go`: every authed route is
  classified; with exactly one module on, only its routes and the core ones
  answer; with exactly one off, only its routes stop; through the handler,
  every route of an off module answers 404 for its method; a viewer gets 404,
  not 403. `cmd/alerter/modules_test.go` and `TestEngineSkipsDisabledModules`
  cover the alerter.
- Vitest, `src/lib/modules.test.js` and `src/components/modulelink.test.js`.
- `e2e/suites/ui/modules.mjs`: in a real browser, each module
  off in turn and then each one alone, every visible page must not call an off
  module's API, link to it, fail a call or log an error.

The six modules of docs/gaps.md (2026-11-20) all fail closed. Without
templates a dashboard keeps its stored variables but does not show or change
them; without analytics a panel or a query using the new functions is
refused with a message naming the module.

Coverage per module on 2026-11-14 (test functions or cases; the matrix tests
above add 5 Go tests and 9 vitest cases that cover every module):

| Module | API (Go unit / integration) | Portal (vitest) | End to end (`e2e/`) |
| --- | --- | --- | --- |
| apm | 41 / 4 | 60 (traces, graph, deployments, failure patterns) | suites/apm (23 checks), qa/scenarios/apm (6), qa/correlation, suites/ui |
| infrastructure | 4 / 0 | 4 | suites/infra (26), qa/scenarios/infrastructure (2), suites/ui |
| logs | 4 / 3 | 31 (explore, native explore, log patterns) | suites/logs (22), qa/scenarios/logs (2), suites/ui |
| metrics | 3 / 0 (new: raw queries) | 25 (explore, dashboards, charts) | suites/metrics (19), qa/scenarios/metrics (2), suites/ui |
| events | 8 / 0 | 2 | suites/events (27), qa/scenarios/events (1), suites/ui |
| alerts | 33 / 6 | 7 + kinds by module | suites/beats (20), qa/scenarios/alerts (4), qa/scenarios/heartbeats (4) |
| slo | 11 / 2 | 17 | suites/slo (20), qa/scenarios/reliability (1) |
| rum | 37 / 6 | 16 | suites/web (44), qa/rum, qa/scenarios/frontend (2) |
| replay | gating only (matrix) | gating only | suites/web, qa/rum |
| schema | 6 / 2 | 6 | suites/schema (18) |
| synthetics | 17 / 2 | 13 | qa/synthetics (test 53, matrix 162) |
| llm | 10 / 1 | 9 | qa/llm, qa/scenarios/ai (3) |
| mcp | 12 / 1 | gating only | suites/mcp (56 checks plus graded AI runs) |
| flow | 2 / 0 | gating only | none yet |

Known gaps: replay has no test of its own beyond gating (the player is
covered end to end by suites/web); infrastructure and events have thin
portal tests; flow has no end-to-end suite yet.

## Cost of a module that is off

Turning a module off hides it and stops the API, the alerter and the
prober for it. It does not yet stop the pipeline work done for it (issue
#106):

- The Flink jobs (trace-analytics for SLOs, service graph, deployments and
  failure patterns; log-patterns; schema-drift) process every tenant's stream
  whatever its flags say.
- rum-collector stores RUM beacons and replay chunks for accounts with rum
  or replay off.
- LLM observability has no ingestion of its own (it queries traces), so it
  costs nothing while off.
