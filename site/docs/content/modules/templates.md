---
title: "Dashboard templates"
description: "A gallery of ready-made dashboards plus dashboard variables, JSON import and export, and TV mode."
order: 15
---

A gallery of ready-made dashboards that install as ordinary native dashboards the account then owns. The same module adds dashboard variables (`$service` in any panel query), JSON export and import of a dashboard, and TV mode in the portal.

## At a glance

| | |
|---|---|
| Module id and flag | `templates`, `module.templates`, off by default (fails closed: `offByDefault` in `apps/services/internal/features/features.go`) |
| Menu | Dashboards: Templates (`/dashboard-templates`) |
| Portal | `apps/portal/src/pages/DashboardTemplates.jsx`, `apps/portal/src/components/DashboardVars.jsx`, variable helpers in `apps/portal/src/lib/gaps.js`, TV mode and export inside `apps/portal/src/components/dashboards/DashboardView.jsx` |
| API | 5 routes under `/api/dashboard-tools/` |
| Backend code | `apps/services/internal/api/gap_templates.go`, `apps/services/internal/api/gap_templates_gallery.go`, manifest `apps/services/plugins/templates/plugin.yaml` |
| Processes | `api` (`apps/services/cmd/api`) |
| Background jobs | none |
| Stream jobs (Flink) | none |
| Storage | PostgreSQL: no table of its own. It writes rows of `dashboards` and owns the column `dashboards.variables` (migration `041_gap_modules.sql`). Variable values are read from the tenant stores (VictoriaMetrics, VictoriaLogs, VictoriaTraces, ClickHouse) |
| Open-source tools | PostgreSQL |
| Needs modules | `dashboards` (core). A query variable also needs the module of its source: metrics, logs, apm (spans) or events |
| Tests | 2 Go test files shared with the other gap modules, 1 vitest file, no suite under `e2e/suites` |

## Write path

```mermaid
flowchart LR
  user["Member in the portal"] --> page["DashboardTemplates.jsx"]
  page --> install["POST /api/dashboard-tools/templates/{id}/install"]
  file["Exported JSON file"] --> imp["POST /api/dashboard-tools/import"]
  install --> ins["insertDashboard (dashboards.go)"]
  imp --> ins
  ins --> val["Dashboard.validate"]
  val --> pg[("PostgreSQL dashboards")]
```

- The gallery is Go code: `dashboardTemplates()` in `gap_templates_gallery.go`. Nothing is stored until a template is installed.
- `templateInstall` copies the board of the template and calls `insertDashboard`, the same function `POST /api/dashboards` uses. The result is a normal dashboard row.
- `dashboardImport` accepts only `nochaos_dashboard: 1` and then also calls `insertDashboard`.
- Variables are validated by `validateVariables` (at most 8, kind `custom` or `query`) and stored in `dashboards.variables`.
- Install and import need the member role (`memberPrefixes` in `apps/services/internal/api/roles.go`).

## Read path

```mermaid
flowchart LR
  page["DashboardTemplates.jsx"] --> list["GET /api/dashboard-tools/templates"]
  list --> gal["dashboardTemplates()"]
  view["DashboardView.jsx"] --> vv["POST /api/dashboard-tools/variable-values"]
  vv --> vm[("VictoriaMetrics")]
  vv --> oql["runOQL"]
  oql --> stores[("VictoriaLogs, VictoriaTraces, ClickHouse")]
  view --> exp["GET /api/dashboard-tools/export/{id}"]
  exp --> pg[("PostgreSQL dashboards")]
```

- `templatesList` answers every template with its panels (as a preview) and `missing_modules`: the modules in `Needs` that are off for the account.
- `variableValues` runs the query of a variable with a 10 s timeout and answers at most 200 values. A metrics variable runs PromQL and reads one label; the others run the query language grouped by one field.
- `variable-values` is registered with `rt.heavy`, so it shares the per-session query limit.
- `dashboardExport` answers the dashboard as a JSON attachment named `<title>.dashboard.json`.
- The portal puts the chosen values in panel queries in the browser (`substituteVars` in `apps/portal/src/lib/gaps.js`). TV mode is `?tv=1` on a dashboard: 30 s refresh, Escape leaves.

## Data

- `dashboards.variables` (jsonb): a list of `{name, label, kind, source, query, field, values, default, include_all}`.
- The export file: `{nochaos_dashboard: 1, exported_at, dashboard: {title, description, tags, panels, variables, rows?, settings?}}`.
- No retention is set by this module. The templates themselves live in the binary.

## When something is down

- Flag off or flagd unreachable: the five routes answer 404 (the module fails closed). A dashboard keeps its stored variables: `updateDashboard` in `apps/services/internal/api/dashboards_versions.go` leaves the column untouched, and `validateVariables` drops variables sent by the client.
- Source module off: `variable-values` answers 400 "the <module> module is off for this account".
- Store unreachable or query error: `variable-values` answers 400 with the error text of the store.
- A template whose `Needs` are off is still listed, with `missing_modules`. Whether install is refused in that case was not verified.

## Maturity

Score: not assessed (no row of its own in `docs/maturity.md`; the "Native dashboards" row names variables, TV mode and export only as part of that feature).

What works: `docs/gaps.md` records every panel of the 6 templates answering 200 with default variables (measured there). `TestDashboardTemplatesValid` checks every template query.
What is left:
- No end-to-end suite under `e2e/suites` (seen in code). A browser script exists at `tests/gaps-ui.mjs`.
- `gap_templates.go` also holds the analytics module code (funnels, `COMPARE WITH`) and registers `POST /api/funnels` inside `templatesRoutes` (seen in code).
- Hard limits: 8 variables per dashboard, 200 values per variable, 100 custom values (seen in code).

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: the handlers are methods of `api.Server` and call `insertDashboard`, `scanDashboard`, `runOQL` and `s.query` from `internal/api`. The module has no table: it writes into `dashboards`, which belongs to the core. `docs/migration/README.md` also lists "configuration-as-code kinds from plugins" as an SDK gap for this group.

## Decisions worth knowing

- A template installs as an ordinary dashboard the account owns; there is no link back to the template (`gap_templates_gallery.go`).
- Without the module a dashboard keeps its variables but does not show or change them (`docs/modules.md`).
- An import is accepted only with the export version marker `nochaos_dashboard` (`gap_templates.go`).
- Variable values enter queries in the browser, escaped per language (`apps/portal/src/lib/gaps.js`). The API parses panel queries with the default value in place (`withDefaults`).
