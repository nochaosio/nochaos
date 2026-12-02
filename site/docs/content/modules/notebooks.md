---
title: "Notebooks"
description: "Investigation notebooks with markdown cells next to live query cells."
order: 14
---

An investigation written as it happens: markdown cells between live query cells over metrics, logs, spans and events. Each notebook has its own time range.

## At a glance

| | |
|---|---|
| Module id and flag | `notebooks`, `module.notebooks`, off by default (fails closed) |
| Menu | Dashboards: Notebooks (`/notebooks`) |
| Portal | `apps/portal/src/pages/Notebooks.jsx`, helpers `move` and `newCell` in `apps/portal/src/lib/gaps.js` |
| API | 5 routes under `/api/notebooks` |
| Backend code | `apps/services/internal/api/gap_notebooks.go`, the `Notebook` kind in `apps/services/internal/api/config_kinds.go`, manifest `apps/services/plugins/notebooks/plugin.yaml` |
| Processes | `api` (`apps/services/cmd/api`) |
| Background jobs | none |
| Stream jobs (Flink) | none |
| Storage | PostgreSQL table `notebooks`. Query cells read the tenant stores through the dashboard query routes |
| Open-source tools | PostgreSQL |
| Needs modules | `dashboards` (core): a query cell is validated and drawn as a dashboard panel |
| Tests | 2 Go test files and 1 vitest file shared with the other gap modules, no suite under `e2e/suites` |

## Write path

```mermaid
flowchart LR
  page["Notebooks.jsx"] --> create["POST /api/notebooks"]
  page --> update["PUT /api/notebooks/{id}"]
  code["Configuration as code, kind Notebook"] --> apply["POST /api/config/apply"]
  create --> val["Notebook.validate"]
  update --> val
  apply --> val
  val --> panel["Dashboard.validate, one panel per query cell"]
  panel --> pg[("PostgreSQL notebooks")]
```

- `notebookCreate` and `notebookUpdate` in `gap_notebooks.go` validate the whole notebook and store the cells as one JSON value.
- A query cell is turned into a `Panel` and checked by `Dashboard.validate` (`apps/services/internal/api/dashboards.go`), so the same query rules apply.
- A markdown cell holds at most 20000 characters. A notebook holds at most 50 cells, an account at most 500 notebooks (the insert checks the count in the same statement).
- Writes need the member role (`memberPrefixes` in `apps/services/internal/api/roles.go`).
- `notebookKind` in `config_kinds.go` lets configuration as code export and apply notebooks; the column `notebooks.config_name` (migration `045_config_names.sql`) keeps the stable name.

## Read path

```mermaid
flowchart LR
  list["Notebooks.jsx list"] --> lget["GET /api/notebooks?q="]
  open["Notebooks.jsx one notebook"] --> get["GET /api/notebooks/{id}"]
  lget --> pg[("PostgreSQL notebooks")]
  get --> pg
  open --> pv["PanelView from Dashboards.jsx"]
  pv --> qm["GET /api/query/metrics"]
  pv --> qo["POST /api/query/oql"]
  qm --> stores[("Tenant stores")]
  qo --> stores
```

- `notebooksList` loads every notebook of the account and filters in Go by `q` over the title, the text of the cells and their titles. It answers counts, not the cells.
- `notebookGet` answers the notebook with its cells.
- The page draws each query cell with `PanelView`, exported by `apps/portal/src/pages/Dashboards.jsx`. The data comes from the dashboard query routes, not from a notebook route.

## Data

Table `notebooks` (migration `041_gap_modules.sql`): `id`, `tenant_id` (cascade on account delete), `title`, `cells` (jsonb), `time_range` (default `1h`), `created_by`, `created_at`, `updated_at`, plus `config_name`. Index `notebooks_tenant (tenant_id, updated_at DESC)`.

A cell: `{id, kind: markdown|query, text, title, source, query, viz, unit, legend}`. No retention is set.

## When something is down

- Flag off or flagd unreachable: every route answers 404 (the module fails closed). The rows stay (comment at the top of `041_gap_modules.sql`).
- PostgreSQL error: the handlers answer through `internalError`.
- A store being down does not affect the notebook routes. The query cells fail one by one in the portal, like dashboard panels; how the page shows it was not verified.

## Maturity

Score: not assessed (no row in `docs/maturity.md`).

What works: `TestNotebookValidate` (unit) and `TestCatalogAndNotebooks` (integration) cover validation and the CRUD.
What is left:
- No end-to-end suite under `e2e/suites` (seen in code).
- The list reads and decodes every notebook of the account on each call, up to 500 with all their cells (seen in code).
- No version history and no optimistic locking: the last `PUT` wins (seen in code).
- The page imports `PanelView` from another page file, `Dashboards.jsx` (seen in code).

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: the handlers are methods of `api.Server` in package `internal/api`; validation calls `Dashboard.validate` and `Panel`; the configuration kind lives in `config_kinds.go`. `docs/migration/README.md` names "configuration-as-code kinds from plugins" as the SDK gap for this group. The table is in the shared `public` schema.

## Decisions worth knowing

- A query cell is a dashboard panel, run the same way, over the notebook's own time range (`gap_notebooks.go`).
- Cells are kept as JSON and validated by the API, not by the database (`041_gap_modules.sql`).
- The limit of 500 notebooks is enforced inside the `INSERT ... SELECT ... WHERE count < limit` statement, and a miss answers 409 (`gap_notebooks.go`).
- A cell id that is empty, repeated or longer than 40 characters is replaced by a new random one on save (`gap_notebooks.go`).
