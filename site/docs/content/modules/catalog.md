---
title: "Service catalog"
description: "Owner, team, tier, runbook and a 9-check readiness scorecard for every service, merged with the services seen in APM."
order: 5
---

The user records what telemetry cannot tell about a service: owner, team, tier, lifecycle, on-call, runbook, repository and chat. The list merges the services typed in with the services seen in APM in the last 24 hours. Each service gets a production-readiness scorecard of 9 checks.

## At a glance

| | |
|---|---|
| Module id and flag | `catalog`, `module.catalog`, off by default (`offByDefault` in `apps/services/internal/features/features.go`) |
| Menu | APM: Service catalog (`/catalog`) |
| Portal | `apps/portal/src/pages/Catalog.jsx`; helpers `filterCatalog` and `scoreKind` in `apps/portal/src/lib/gaps.js` (file shared with other modules) |
| API | 4 routes under `/api/catalog`: list, get, put and delete by service name |
| Backend code | `apps/services/internal/api/gap_catalog.go` (types, validation, scorecard, handlers, routes) |
| Processes | `apps/services/cmd/api` |
| Background jobs | none |
| Stream jobs (Flink) | none |
| Storage | PostgreSQL: `service_catalog`. Reads `slos` and `alert_rules` (owned by other modules). Reads `oop_red_calls_total` from the tenant VictoriaMetrics |
| Open-source tools | PostgreSQL, VictoriaMetrics (read only, for "seen in APM") |
| Needs modules | none declared in the manifest. With `apm` off the "seen" set is empty and the telemetry check fails (soft dependency, `seenServices`) |
| Tests | 2 Go test files and 1 portal test file, all shared with the other gap modules; no e2e suite |

## Write path

```mermaid
flowchart LR
  editor["Catalog.jsx editor"] --> apijs["apps/portal/src/api.js"]
  apijs --> gate["API: session, module gate, role member"]
  gate --> put["catalogPut (gap_catalog.go)"]
  put --> val["validate"]
  val --> pg["PostgreSQL: service_catalog"]
```

- A member (or higher role) saves an entry with `PUT /api/catalog/{service}`. `/api/catalog` is in `memberPrefixes` in `apps/services/internal/api/roles.go`, so read-only roles cannot write. The page hides the edit buttons for them.
- `validate` trims the fields and checks lengths, tier (`tier1`, `tier2`, `tier3` or empty), lifecycle (`experimental`, `production`, `deprecated` or empty) and that runbook and repository are http(s) links. Tags are cleaned to at most 20.
- The insert is an upsert on `(tenant_id, service)`. A new service is only inserted while the account has fewer than 2000 entries; an existing one can always be updated.
- `updated_by` is the session user. `DELETE /api/catalog/{service}` removes the entry; the telemetry stays.
- Nothing in the telemetry pipeline writes to this module.

## Read path

```mermaid
flowchart LR
  page["Catalog.jsx"] --> apijs["apps/portal/src/api.js"]
  apijs --> gate["API: session, module gate"]
  gate --> list["catalogList (gap_catalog.go)"]
  list --> pg["PostgreSQL: service_catalog"]
  list --> cov["PostgreSQL: slos, alert_rules"]
  list --> vm["VictoriaMetrics: oop_red_calls_total, 24 h"]
  list --> score["scorecard"]
```

- `GET /api/catalog` loads the account's entries, then `seenServices` asks VictoriaMetrics which services had server or consumer calls in the last 24 hours. Seen services without an entry are added as empty rows (`documented: false`).
- `coverage` reads which services have an SLO (`slos`) or an alert rule (`alert_rules.config->>'service'`).
- `scorecard` grades each entry on 9 checks: owner or team, tier, on-call, runbook, repository, description, sends traces, has an SLO, has an alert rule. The score is the percentage passed.
- The answer holds `services`, a count per team and the average score. `GET /api/catalog/{service}` returns one entry the same way, 404 when it is neither stored nor seen.
- The page loads once (`useAsync`); it does not poll.

## Data

- `service_catalog` (migration `apps/services/internal/db/migrations/041_gap_modules.sql`): key `(tenant_id, service)`; description, team, owner, tier, lifecycle, oncall, runbook_url, repo_url, chat, language, tags (text[]), updated_by, updated_at. `tenant_id` references `tenants(id)` with `ON DELETE CASCADE`.
- No retention rule: entries stay until deleted or the account is removed.
- Limits: 2000 entries per account; service name up to 200 characters; description up to 2000.
- The scorecard is computed on every read and is not stored.

## When something is down

- VictoriaMetrics does not answer within 5 s, or `apm` is off: `seenServices` returns an empty set. The list still answers with the stored entries; every service shows `seen: false` and fails the telemetry check. No warning is returned.
- PostgreSQL fails (entries or coverage): the handlers answer through `internalError`.
- No stream job is involved, so Flink being down does not affect this module.

## Maturity

Score: 3 of 5 (docs/maturity.md, 2026-11-23).

What works: CRUD and permissions passed the campaign; an editor reset bug was fixed.
What is left:
- Owner and team are not shown on the service page.
- Seen in code: no e2e suite; the Go and portal tests are shared files (`gap_test.go`, `gap_integration_test.go`, `gaps.test.js`).
- Seen in code: a metrics outage is indistinguishable from "service sends no traces" in the scorecard.
- Seen in code: no MCP tool, no config-as-code kind and no entry in the manifest for them.
- Seen in code: the list is not paginated; the alert coverage only matches rules whose config has a `service` field.

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: the handlers are methods of `api.Server` in `apps/services/internal/api`. They call `s.query` and the label constants of the APM file `telemetry_red.go`, and read the `slos` and `alert_rules` tables of the `slo` and `alerts` modules directly. The table is created in a migration shared with the other 2026-11-20 modules. Portal helpers sit in the shared `lib/gaps.js`.

## Decisions worth knowing

- The module was added on 2026-11-20 to close gaps against other products (ownership and scorecards) and ships off; a flag rule opens it (`apps/services/internal/features/features.go`, `docs/gaps.md`).
- The catalog merges services seen in APM with typed ones, so a service does not need telemetry to be listed (`apps/services/internal/api/gap_catalog.go`).
- The entry cap is enforced inside the INSERT statement, so an update of an existing service never hits it (`catalogPut` in `gap_catalog.go`).
- Runbook and repository must be http or https links; other schemes are refused (`validURL` in `gap_catalog.go`, tested in `apps/services/internal/api/gap_test.go`).
