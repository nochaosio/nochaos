---
title: "Events"
description: "Business events sent as JSON lines, stored in the tenant's ClickHouse, with search, facets, a histogram and a read-only SQL console."
order: 9
---

The user sends business events as JSON lines and explores them: search, filters, facets, a level histogram and a read-only SQL console.
Events live in the account's own ClickHouse.

## At a glance

| | |
|---|---|
| Module id and flag | `events`, `module.events`, on by default |
| Menu | Explore: Events (`/events`) |
| Portal | `apps/portal/src/pages/Events.jsx`, `apps/portal/src/lib/events.js` |
| API | 5 routes under `/api/events` |
| Backend code | `apps/services/internal/api/telemetry_events.go`, `apps/services/internal/api/telemetry_events_trim.go`, `apps/services/internal/api/account.go` (`setEvents`), `apps/services/internal/router/router.go` (`splitEvents`) |
| Processes | `apps/services/cmd/api` (read, jobs), `apps/services/cmd/tenant-router` (write), `apps/services/cmd/authz` (ingestion auth, `events_disabled`) |
| Background jobs | `events-ready` every 5 seconds, `trim-events` every minute |
| Stream jobs (Flink) | none |
| Storage | PostgreSQL: no table of its own (column `tenants.events_enabled`). Events: ClickHouse table `oop.events`, one ClickHouse per tenant |
| Open-source tools | ClickHouse, Vector, Kafka |
| Needs modules | none |
| Tests | 4 unit test files, e2e suite `e2e/suites/events` |

## Write path

```mermaid
flowchart LR
  client["POST /v1/events NDJSON"] --> edge["Envoy + authz"]
  edge --> gw["events gateway (Vector)"]
  gw --> router["tenant-router /v1/events"]
  gw -. "STREAM=1" .-> kafka["Kafka events.raw"]
  router --> ch["ClickHouse oop.events (tenant)"]
```

- `authz` refuses the request with 403 `events_disabled` while events are off for the account (`apps/services/internal/authz/authz.go`).
- The events gateway Vector (`dev/config/events-gw.yaml`) checks the tenant header, takes `event_type` or `type` (default `event`, at most 128 characters), drops bodies over 1 MiB and writes to `tenant-router`.
- `splitEvents` in `apps/services/internal/router/router.go` groups the lines by `tenant_id`, applies the privacy masker and inserts as the ClickHouse user `writer` with `INSERT INTO oop.events FORMAT JSONEachRow`.
- With `STREAM=1`, `render_events_gw` in `scripts/dev.sh` adds a Kafka sink to `events.raw` (keyed by tenant), so usage is counted.

## Read path

```mermaid
flowchart LR
  page["/events Events.jsx"] --> s["GET /api/events/search"]
  page --> f["GET /api/events/facets, /histogram"]
  page --> sql["POST /api/events/sql"]
  s --> gate["module gate + query limit"]
  f --> gate
  sql --> gate
  gate --> ch["ClickHouse, user grafana (read-only)"]
```

- `Events.jsx` polls search, facets and histogram every 15 seconds.
- `eventFilter` (`telemetry_events.go`) builds the WHERE clause. Every value is a bound ClickHouse parameter, never concatenated.
- `eventsSearch` walks back through windows of 1 h, 6 h, 24 h and 72 h and stops when the page is full. All windows share one 9 second budget.
- Free text uses the materialized column `search_text` with an n-gram index. If the tenant's table does not have the column yet, `eventsQuery` runs the statement again with the slow, exact filter.
- `eventsSQL` runs the user's statement as the read-only user `grafana`, capped at 1000 rows and 20000 characters. The database itself refuses writes and DDL.
- The same routes back the MCP tools `search_events` and `query_events_sql`.

## Data

- Table `oop.events`, created by `infra/charts/tenant-stack/templates/events.yaml`: `timestamp`, `environment`, `event_type`, `body` (JSON), `search_text` (materialized, lower case of type and body). Partitioned by day, ordered by `(event_type, timestamp)`.
- Retention: a ClickHouse TTL of `retention.events.days` (default 7 days in `infra/charts/tenant-stack/values.yaml`).
- Size: the job `trim-events` drops the oldest daily partitions while the table is above the plan's events storage share. It never drops the newest partition.
- Derived fields are read from the body: status from `status`, `alert_type`, `level` or `severity`; source from `source` or `service`; title from `title` or `message`.
- ClickHouse users: `writer` (insert), `grafana` (read-only, `readonly=2`), `eraser` (select, delete, drop partition).

## When something is down

- ClickHouse unreachable: 503 with `Retry-After: 30`. A query over the time limit: 422 "query took too long" (`apps/services/internal/api/telemetry_backend_errors.go`).
- ClickHouse stops a statement itself after 9 seconds, under the client's 10 second timeout, so it does not run on after the client gave up.
- A new account: `events-ready` opens ingestion only after the tenant's ClickHouse probes healthy. Until then `authz` refuses events.
- The tenant has no events backend: `tenant-router` does not retry ("retrying cannot help", comment in `router.go`).
- Flink is not part of the read path. Without the stream, events are stored but not counted for usage (see `scripts/dev.sh`).

## Maturity

Score: 4 of 5 (Events explorer).

What works: NDJSON ingestion, search, facets, read-only SQL (DROP and INSERT refused, 9 s limit).
What is left:
- Raw ClickHouse errors reach the user.
- `POST /api/events` (the on/off switch) is listed in the manifest but its handler sits in the account code, `account.go` (seen in code).
- Facets run five statements one after the other per request (seen in code).
- The manifest lists `vector` and `clickhouse` only; with `STREAM=1` Kafka is also on the write path (seen in code).

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: the handlers are methods of `api.Server`; `clickhouse()` is also called by the funnel code in `gap_templates.go` and by the query language in `dashboards.go`; the on/off state is a column of the shared `tenants` table plus a Redis key read by `authz`; `trim-events` and `events-ready` are registered in the shared `jobs.go`.

## Decisions worth knowing

- Everything runs as the read-only user; filters are bound as query parameters (`telemetry_events.go`, file comment).
- The search walks back window by window because `ORDER BY timestamp DESC LIMIT n` over the whole range made ClickHouse match every row of every day (`telemetry_events.go`, `searchSteps`).
- A facet ignores its own filter so the other values stay visible (`eventsFacets`).
- User-fixable errors are 422, not 502 or 504, because Cloudflare replaces the body of a 502 or 504 with its own page (`telemetry_backend_errors.go`).
- VictoriaLogs and VictoriaTraces trim by disk size themselves; ClickHouse only has a TTL, so the API drops partitions (`telemetry_events_trim.go`).
