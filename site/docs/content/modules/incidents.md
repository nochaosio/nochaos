---
title: "Incidents"
description: "Incident management with severity, status, commander, timeline, linked alerts and services."
order: 3
---

The user declares an incident, gives it a severity (SEV1 to SEV4), a status and a commander, links the services and alert rules involved, and keeps a timeline of every change and note. The list shows open incidents and the mean time to resolve over the last 30 days.

## At a glance

| | |
|---|---|
| Module id and flag | `incidents`, `module.incidents`, off by default (`offByDefault` in `apps/services/internal/features/features.go`; the manifest has no flag block) |
| Menu | Respond: Incidents (`/incidents`) |
| Portal | `apps/portal/src/pages/Incidents.jsx` (list and `IncidentDetail`), helpers in `apps/portal/src/lib/gaps.js` (shared with other modules) |
| API | 6 routes under `/api/incidents` |
| Backend code | `apps/services/internal/api/gap_incidents.go` |
| Processes | `apps/services/cmd/api` |
| Background jobs | none |
| Stream jobs (Flink) | none |
| Storage | PostgreSQL: `incidents`, `incident_events`. No telemetry store |
| Open-source tools | PostgreSQL |
| Needs modules | none. Linked alerts show their live state only while `alerts` is on |
| Tests | 2 Go test files and 1 portal test file, all shared with other modules; no e2e suite under `e2e/suites`; browser check in `tests/gaps-ui.mjs` |

## Write path

```mermaid
flowchart LR
  user["Incidents.jsx"] --> create["POST /api/incidents"]
  user --> update["PUT /api/incidents/{id}"]
  user --> note["POST /api/incidents/{id}/notes"]
  create --> patch["incidentPatch.apply"]
  update --> patch
  patch --> inc[("incidents")]
  patch --> ev[("incident_events")]
  note --> ev
```

- Everything is typed by a person. Nothing creates an incident automatically.
- `incidentCreate` (`gap_incidents.go`) takes a per-account advisory lock, refuses more than 500 open incidents, and gives the incident the next number of the account.
- `incidentPatch.apply` validates a create or an update and returns the timeline entries the change writes (title, severity, status, commander, linked services and alerts).
- `incidentUpdate` writes the row and its timeline entries in one transaction. Setting status to `resolved` sets `resolved_at`.
- `incidentNote` adds a note of 1 to 5000 characters to the timeline.

## Read path

```mermaid
flowchart LR
  list["Incidents.jsx list"] --> apiList["GET /api/incidents?status="]
  detail["IncidentDetail"] --> apiGet["GET /api/incidents/{id}"]
  apiList --> gate["Module gate auth_modules.go"]
  apiGet --> gate
  gate --> inc[("incidents")]
  gate --> ev[("incident_events")]
  gate --> rules[("alert_rules, alert_states")]
```

- `incidentsList` returns up to 500 incidents, newest first, filtered by `status` (open, resolved, all), plus the open count, the resolved count of 30 days and `mttr_seconds_30d`.
- `incidentGet` returns the incident, its timeline, and the linked alert rules with their current state.
- The linked alerts are read straight from `alert_rules` and `alert_states`, and only when the alerts module is on for the session.
- Every query is scoped by the session tenant.

## Data

- `incidents`: `id`, `tenant_id`, `number` (unique per tenant), `title`, `severity`, `status`, `commander`, `summary`, `services` (text array), `alert_ids` (text array), `created_by`, `started_at`, `resolved_at`, `updated_at`.
- `incident_events`: the timeline. `kind` is created, note, status, severity, commander, title or link. Deleted with the incident.
- Limits in code: title 200 characters, summary 5000, 30 services, 30 linked alerts, 500 open incidents per account.
- No retention is set in the code. Rows stay when the module is turned off (`apps/services/internal/db/migrations/041_gap_modules.sql`).

## When something is down

- The module needs only PostgreSQL. A database error answers through `internalError`.
- With the alerts module off, an incident still opens; its `alerts` list comes back empty.
- A linked alert rule that was deleted is not returned (the join finds nothing). The id stays in `alert_ids`.
- With the flag off the routes answer 404 (module gate in `auth_modules.go`).

## Maturity

Score: 3 of 5.

What works: status changes, resolve and MTTR were verified after a bug that silently dropped every update was fixed.
What is left:
- No "declare incident" from an alert.
- No notification when an incident is declared or changes; the module does not use `internal/notify`. Seen in code.
- No dedicated e2e suite, and no audit log call in `gap_incidents.go`. Seen in code.
- Not a configuration-as-code kind and no MCP tool (the manifest lists none).

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: the handlers are methods of `api.Server` in `internal/api` and use its session, module check and helpers. `incidentGet` reads the alerts module's tables (`alert_rules`, `alert_states`) directly. The portal helpers live in `lib/gaps.js` with those of other modules.

## Decisions worth knowing

- Every change writes a timeline entry with its author (`apps/services/internal/api/gap_incidents.go`).
- One number per account: an advisory lock keeps two creates apart (`gap_incidents.go`).
- The table belongs to one module flag; the rows stay when the module is off and come back when it is on again (`apps/services/internal/db/migrations/041_gap_modules.sql`).
- The module was built to close a gap against New Relic, Datadog and Dynatrace (`docs/gaps.md`).
