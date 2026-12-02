---
title: "Dashboards"
description: "Native dashboards on a grid with PromQL and query-language panels, stars and version history; core, no flag."
order: 13
---

Native dashboards: panels on a 24-column grid, each with up to five queries over the account's metrics (PromQL), logs, spans or business events (the query language of `internal/oql`). Boards have sections, stars per person and a version history with restore. It is core today: there is no flag and no manifest.

## At a glance

| | |
|---|---|
| Module id and flag | `dashboards`, no flag (core). The routes are listed as core in `apps/services/internal/api/auth_modules_matrix_test.go`; `/dashboards` is in `CORE_PATHS` of `apps/portal/src/lib/features.js` |
| Menu | Dashboards: Dashboards (`/dashboards`) |
| Portal | `apps/portal/src/pages/Dashboards.jsx`, `apps/portal/src/components/dashboards/` (15 files), `apps/portal/src/lib/boards.js`, `panels.js`, `grid.js`, `formula.js`, `oqlbuild.js`, `promql.js`; `apps/portal/src/lib/dashboards.js` builds links to the tenant Grafana boards |
| API | 11 routes: 10 under `/api/dashboards` and `POST /api/query/oql` |
| Backend code | `apps/services/internal/api/dashboards.go`, `dashboards_layout.go`, `dashboards_versions.go`, package `apps/services/internal/oql`, the `Dashboard` kind in `apps/services/internal/api/config_kinds.go` |
| Processes | `api` (`apps/services/cmd/api`) |
| Background jobs | none |
| Stream jobs (Flink) | none |
| Storage | PostgreSQL: `dashboards`, `dashboard_stars`, `dashboard_versions`. Telemetry is read from VictoriaMetrics (metrics), VictoriaLogs (logs), VictoriaTraces (spans) and ClickHouse (`oop.events`) |
| Open-source tools | PostgreSQL, VictoriaMetrics, VictoriaLogs, VictoriaTraces, ClickHouse, Grafana (the provisioned boards the list also shows) |
| Needs modules | none to exist. A query needs the module of its source: `logs`, `apm` (spans), `events`, and `metrics` for PromQL panels. `templates` adds variables, `analytics` adds `funnel()`, `percentage()`, `filter()` and `COMPARE WITH` |
| Tests | 4 Go test files in `internal/api`, 4 in `internal/oql`, 6 vitest files, e2e suite `e2e/suites/dashboards` |

## Write path

```mermaid
flowchart LR
  editor["Dashboards.jsx, edit mode"] --> save["POST or PUT /api/dashboards"]
  save --> val["Dashboard.validate"]
  val --> parse["oql.Parse per logs, spans or events query"]
  val --> pg[("PostgreSQL dashboards")]
  save --> hist[("dashboard_versions")]
  star["PUT /api/dashboards/{id}/star"] --> stars[("dashboard_stars")]
  code["Config as code, kind Dashboard"] --> val
```

- A dashboard is a draft in the browser until Save. `dashboardCreate` and `dashboardUpdate` (`dashboards.go`) validate it with the modules of the account.
- `Dashboard.validate` cleans every panel, parses each logs, spans or events query with `oql.Parse`, and refuses analytics functions when that module is off. `dashboards_layout.go` validates the grid, rows, extra queries, the formula and display options.
- `updateDashboard` (`dashboards_versions.go`) runs one transaction: the current content is copied to `dashboard_versions`, the row gets the new content and the next version. The newest 30 versions are kept.
- A restore is a new save, so it can be undone too.
- Telemetry itself is not written by this module. It arrives through the shared ingestion path (see `docs/modules/ingestion.md`).

## Read path

```mermaid
flowchart LR
  view["DashboardView.jsx"] --> get["GET /api/dashboards/{id}"]
  get --> pg[("PostgreSQL")]
  panel["usePanelData.js"] --> qm["GET /api/query/metrics"]
  panel --> qo["POST /api/query/oql"]
  qo --> comp["oql compile"]
  comp --> vl[("VictoriaLogs")]
  comp --> vt[("VictoriaTraces")]
  comp --> ch[("ClickHouse oop.events")]
  qm --> vm[("VictoriaMetrics")]
```

- The portal loads the board, then each panel runs its queries. PromQL goes through `GET /api/query/metrics`, which belongs to the metrics module.
- `oqlQuery` (`dashboards.go`) parses the text, checks the module of the source (`oqlModule`), and runs it with a 10 s deadline. Logs and spans compile to LogsQL (`runLogsOQL`); events compile to ClickHouse SQL with bound parameters (`runEventsOQL`).
- `shapeOQLAt` turns store rows into series or a table. Formulas between queries A to E are computed in the browser (`apps/portal/src/lib/formula.js`).
- `POST /api/query/oql` is registered with `rt.heavy`: it shares the cap on concurrent queries (`apps/services/internal/api/query_limit.go`). Viewers may call it (`viewerWrites` in `roles.go`).
- `dashboardsList` answers panel counts, the caller's stars and a mini map of the layout (`thumbs`).

## Data

- `dashboards` (migrations `040`, `041`, `045`, `048`): `id`, `tenant_id`, `title` (unique per account), `description`, `tags`, `panels` jsonb, `variables` jsonb, `layout` jsonb (`{rows, settings}`), `version`, `created_by`, `updated_by`, timestamps, `config_name`.
- `dashboard_stars`: one row per person and dashboard.
- `dashboard_versions`: a copy of the content per replaced version; the API keeps the newest 30 (`maxVersions`).
- Limits in code: 200 dashboards per account, 50 panels, 20 rows, 5 queries per panel, 20 series, absolute windows up to 30 days. OQL: query up to 2000 characters, 4 aggregations per `oql.go` constants, `LIMIT` up to 1000.
- Retention of the telemetry is the plan's; `parseWindow` checks an absolute window against it.

## When something is down

- A source module off: `POST /api/query/oql` answers 400 "the <module> module is off for this account". Analytics functions without the module answer 400 with a message naming it.
- Logs or traces store unreachable: `runLogsOQL` answers "logs store unreachable" or "spans store unreachable" (400 to the client). A non-200 from the store answers "query failed" with up to 2000 bytes of the store's message.
- A query over 10 s answers 422 "the query took longer than 10 s".
- Too many queries at once answer 429 (`limitQueries`). The limit is per API replica.
- The stream jobs are not involved: no panel source reads a table Flink fills. Behaviour when PostgreSQL is down is the generic `internalError` path.

## Maturity

Score: 4 of 5 (rows "Native dashboards" and "Query language (OQL)" in `docs/maturity.md`, both 4 after the retest).

What works: 24-column grid with drag and resize, full screen editor with live preview, PromQL and query-language builders, queries A to E with formulas, stat with sparkline and change, gauge, heatmap, table, zoom by dragging, shared crosshair, stars, version history with restore. 17 of 17 browser checks against the real API. OQL `level = 'error'` now matches (case-insensitive, warn equals warning).
What is left:
- Formulas only on time series (`docs/maturity.md`).
- No drag between rows (`docs/maturity.md`).
- No flag and no manifest: `docs/migration/status.md` says it must become a module before it can become a plugin (seen in code and docs).
- `moduleRoutes` and `docs/modules.md` attach dashboards to the metrics module in comments, while the routes are core (seen in code).
- The per-session query limit is per API replica (`docs/maturity.md`, "Architecture and scale").

Migration to a plugin: step 0 of 5. It has no manifest under `apps/services/plugins/` and no flag; `docs/migration/README.md` puts it last (step 8 of the order).
What blocks the next step: `Dashboard`, `Panel` and `insertDashboard` are used directly by templates, notebooks and the configuration kinds, all in package `internal/api`. `POST /api/query/oql` reads three stores of other modules. `gap_templates.go` adds methods to `Dashboard` (`validateVariables`, `withDefaults`).

## Decisions worth knowing

- Values never enter generated query text unescaped: LogsQL gets quoted literals, ClickHouse gets bound parameters, field names match a strict pattern (`apps/services/internal/oql/oql.go`).
- Every layout field is optional: a board saved before the grid loads and gets its layout from `packLegacy`, the same packing the portal does (`dashboards_layout.go`).
- Every save copies what it replaces to the history, and a restore is a new version (`dashboards_versions.go`).
- Stars are personal, so any role may set its own (`dashboards_versions.go`).
- Spans are queried like logs because VictoriaTraces answers the same LogsQL (`dashboards.go`, `runLogsOQL`).
