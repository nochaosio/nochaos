---
title: "Funnels"
description: "Funnel builder over business events, plus funnel(), percentage(), filter() and COMPARE WITH in the query language."
order: 8
---

The user builds a funnel over business events: from 2 to 10 steps, each a condition, counted per user, session or any other event field, in order.
The module also unlocks `funnel()`, `percentage()`, `filter()` and `COMPARE WITH` in the query language used by dashboards.

## At a glance

| | |
|---|---|
| Module id and flag | `analytics`, `module.analytics`, off by default (the flagd file turns it on for listed tenants) |
| Menu | Explore: Funnels (`/funnels`) |
| Portal | `apps/portal/src/pages/Funnels.jsx`, `apps/portal/src/lib/gaps.js` (`funnelBars`, `funnelQueryText`, `move`) |
| API | 1 route: `POST /api/funnels` |
| Backend code | `apps/services/internal/api/gap_templates.go` (`funnelRun`, `funnelQuery`, `runFunnelOQL`, `shapeFunnel`, `mergeCompare`), `apps/services/internal/oql` (parser and ClickHouse compiler), `apps/services/internal/api/dashboards.go` (`oqlQuery`) |
| Processes | `apps/services/cmd/api` |
| Background jobs | none |
| Stream jobs (Flink) | none |
| Storage | No PostgreSQL table. Reads ClickHouse `oop.events` of the tenant |
| Open-source tools | ClickHouse |
| Needs modules | `events` |
| Tests | 3 unit test files (shared with other gap modules and the query language), no suite under `e2e/suites`; a browser script in `tests/gaps-ui.mjs` |

## Write path

```mermaid
flowchart LR
  client["POST /v1/events NDJSON"] --> events["events module pipeline"]
  events --> ch["ClickHouse oop.events (tenant)"]
```

- The module writes nothing. It reads the events the `events` module stores (see `docs/modules/events.md`).
- The funnel definition is saved in the browser only: `usePref('oop-ui:funnel', ...)` in `apps/portal/src/pages/Funnels.jsx`, backed by `localStorage` (`apps/portal/src/lib/prefs.js`).

## Read path

```mermaid
flowchart LR
  page["/funnels Funnels.jsx"] --> api["POST /api/funnels"]
  api --> gate["module gate: analytics and events"]
  gate --> build["funnelQuery: writes funnel() text"]
  build --> oql["oqlQuery + internal/oql"]
  oql --> ch["ClickHouse windowFunnel, read-only user"]
  ch --> shape["shapeFunnel: reached per step"]
```

- `funnelRun` (`gap_templates.go`) takes `{field, steps, where, range, env}`. `funnelQuery` checks the field name, parses each step condition on its own so an error names the step, and writes one `funnel(...) FROM events` query.
- `runQueryText` hands that text to `oqlQuery` (`dashboards.go`), the same handler as `POST /api/query/oql`.
- `internal/oql` (`oql.go`, `compile.go`) compiles the query to ClickHouse: `windowFunnel` over the time range, grouped by the field, then a count per level.
- `runFunnelOQL` runs it through `clickhouse()` (read-only user, 9 second limit). `shapeFunnel` turns "stopped at level" into "reached step", with the share of the first step and of the step before.
- The route is `rt.heavy`, so the per-session and per-account query limits apply.

## Data

- Nothing stored on the server. Input is `oop.events` in the tenant's ClickHouse.
- The answer has one row per step: `step`, `count`, `of_first`, `of_prev`, plus the compiled SQL.
- The funnel window is the whole selected time range (`win` parameter of `windowFunnel` in `apps/services/internal/oql/compile.go`). There is no separate conversion window.

## When something is down

- `analytics` off: `/api/funnels` is gated by `moduleRoutes`. `events` off: also gated, through `alsoNeeds` (`apps/services/internal/api/auth_modules.go`).
- A dashboard query that uses `funnel()`, `percentage()`, `filter()` or `COMPARE WITH` with the module off: 400 with a message that names the module (`errAnalyticsOff`).
- A bad step condition: 400 "step N: write a condition such as type = 'cart.add'".
- A query over 10 seconds: 422 "the query took longer than 10 s". Any other error, ClickHouse unreachable included, is returned as 400 with the error text (`oqlQuery` in `dashboards.go`); it does not go through `backendError`.
- Flink is not used.

## Maturity

Score: 3 of 5 (Funnels).

What works: correct maths.
What is left:
- Saved only in the browser, no conversion window.
- One funnel per browser: a single preference key holds it (seen in code).
- The code lives in `gap_templates.go`, mixed with the templates module (seen in code).
- No suite under `e2e/suites`; the unit tests are shared files `gap_test.go` and `advanced_test.go` (seen in code).
- The manifest has no flag block, while the code and flagd treat the module as off by default (seen in code).

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: `funnelRun` is a method of `api.Server` and calls `oqlQuery` and `clickhouse()`, which belong to dashboards and events; the query language package `internal/oql` is shared with dashboards; the dashboard validator checks the module flag directly (`dashboards.go`, `dashboards_layout.go`).

## Decisions worth knowing

- The builder does not run its own SQL. It writes a `funnel()` query, "so any panel can show the same" (`Funnels.jsx`, `gap_templates.go`).
- `funnel()` is the only aggregation of its query and takes no BY, TIMESERIES or COMPARE WITH (`apps/services/internal/oql/oql.go`).
- A funnel has at most 10 steps (`oql.MaxFunnel`).
- A funnel panel needs the events source and the analytics module; without them the dashboard is refused on save (`dashboards.go`).
- The module was added as one of the gap modules of 2026-11-20 (`docs/gaps.md`, comment in `auth_modules.go`).
