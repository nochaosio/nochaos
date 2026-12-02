---
title: "Schema changes"
description: "Attribute drift and semantic convention checks on what services send, with a human acknowledgement."
order: 25
---

Telemetry governance. The platform learns which attributes every span operation, metric and log scope of a service carries, with their types and approximate cardinality, and reports what changes: added or removed attributes, type changes, deprecated semantic convention names, renames and cardinality jumps. A member can acknowledge a change.

## At a glance

| | |
|---|---|
| Module id and flag | `schema`, `module.schema`, on by default in code and in the manifest (`apps/services/plugins/schema/plugin.yaml`). `infra/flags/modules.flagd.json` sets `defaultVariant: "off"` |
| Menu | Settings, Data: Schema changes (`/schema`). The manifest declares no menu entry; the item is in `SETTINGS_NAV` of `apps/portal/src/lib/nav.js` |
| Portal | `apps/portal/src/pages/SchemaChanges.jsx`, `apps/portal/src/lib/schema.js` |
| API | 3 routes under `/api/schema/` |
| Backend code | `apps/services/internal/api/analytics_schema.go`, `analytics_schema_semconv.go`, routes in `analytics_routes.go`; Flink package `apps/flink-jobs/src/main/java/io/nochaos/oop/stream/schema` |
| Processes | `api`; the Flink session cluster running `schema-drift` |
| Background jobs | `retention` (5 min, shared; prunes `schema_changes` after 90 days and `schema_attributes` after 30 days, `apps/services/internal/api/retention.go`) |
| Stream jobs (Flink) | `schema-drift` (`schema.SchemaDriftJob` in `apps/flink-jobs/submit-jobs.sh`) |
| Storage | PostgreSQL `schema_attributes`, `schema_changes`. No telemetry store is read by the API |
| Open-source tools | Apache Flink, Kafka (source topics), PostgreSQL |
| Needs modules | none in the manifest; it needs the capability `stream-aggregation` |
| Tests | 9 unit and integration test files (2 Go, 1 portal, 6 Flink); e2e `e2e/suites/schema` |

## Write path

```mermaid
flowchart LR
    kafka[("Kafka otlp.traces, otlp.metrics, otlp.logs")] --> decode["Decode (Observations)"]
    decode --> gate["SubjectGate, 300 subjects per service"]
    gate --> learner["SchemaLearner (SubjectSchema)"]
    learner -->|"absolute rows"| attrs[("PostgreSQL schema_attributes")]
    learner -->|"side output"| changes[("PostgreSQL schema_changes")]
    gate -->|"limit_reached"| changes
```

- `SchemaDriftJob.java` reads the three OTLP topics with the consumer group `oop-flink-schema-drift` and turns each batch into observations (`Observations.java`). Malformed batches are counted, not fatal.
- `SubjectGate.java` is keyed by tenant, environment and service and admits at most 300 subjects per service; beyond that it reports `limit_reached`.
- `SchemaLearner.java` keeps one `SubjectSchema` per subject. It learns silently for 10 minutes of event time and at least 10 records, then judges every event-time minute (`SubjectSchema.java`).
- Cardinality is an estimate from a sketch (`Sketch.java`). Attribute values are never stored.
- `AttributeSink` rewrites the subject's rows with absolute values; `ChangeSink` upserts by `(tenant_id, id)` and never touches `acked_by` or `acked_at`, so a replay converges.
- The only write from the API is `POST /api/schema/changes/{id}/ack` (`schemaAck`): it records who acknowledged and when; the first acknowledgement wins.

## Read path

```mermaid
flowchart LR
    page["SchemaChanges.jsx"] -->|"GET /api/schema/changes, /api/schema/attributes"| api["api (analytics_schema.go)"]
    api -->|"module.schema check"| gate["auth_modules.go"]
    api -->|"SQL by tenant, range, env, filters"| pg[("PostgreSQL schema_changes, schema_attributes")]
    api -->|"semconv hints"| hints["analytics_schema_semconv.go"]
    mcp["MCP tool list_schema_changes"] --> api
```

- `schemaChanges` validates the filters (`parseChangeFilters`), then runs three queries on `schema_changes`: the page (default 200 rows, at most 1000), a summary by kind, and the list of services with changes.
- `schemaAttributes` lists services first; with a `service` it returns the learned attributes grouped by subject, cut at 5000 rows with `truncated: true`.
- Each attribute gets a semantic convention hint (stable, deprecated and its replacement) from `analytics_schema_semconv.go`.
- The summary ignores the kind and status filters so the KPIs stay still while the table is filtered (comment in the handler).

## Data

- `schema_attributes` (migration `014_schema_drift.sql`): key `(tenant_id, environment, service, signal, subject, scope, attribute)`, plus `value_type`, `cardinality_estimate`, `first_seen`, `last_seen`.
- `schema_changes`: key `(tenant_id, id)`, `kind`, `attribute`, `scope`, `old_value`, `new_value`, `detected_at`, `acked_by`, `acked_at`. `old_value` and `new_value` hold a type, a name or a count, never a data value.
- Change kinds: `attribute_added`, `attribute_removed`, `type_changed`, `semconv_rename`, `cardinality_jump`, `deprecated_attribute`, `limit_reached`.
- Retention: 90 days for changes, 30 days for attributes not seen (`retention.go`). Migration `023_account_deletion.sql` lists both tables among those fenced after an account is removed.

## When something is down

- The Flink job is not running: nothing new is written. The API still answers from PostgreSQL, so the page shows old rows or the empty state with a hint that names the `schema-drift` job (`FlinkHint` in `SchemaChanges.jsx`). There is no freshness or "job not running" signal in the API response. Seen in code.
- PostgreSQL query fails: 500 through `internalError`.
- An unknown or malformed change id on ack: 404.
- With the flag off the Flink job keeps running (per `docs/architecture.md`); only the routes and the MCP tool are hidden.

## Maturity

Score: not assessed. docs/maturity.md has no row for Schema changes.

What works: not assessed by the campaign. The repository has `e2e/suites/schema`, which checks reported changes, the learned schema, filters, acknowledging and the screen (its README).
What is left:
- Not scored in the 2026-11-23 campaign.
- No freshness signal when the stream job is down. Seen in code.
- The flag is off by default in the cluster flag file while the code and manifest default is on. Seen in code.
- Acknowledging does not feed back into the job: the baseline is always the current learned schema. Seen in code.
- Hard limits: 300 subjects per service, 128 attribute keys per subject, 5000 attribute rows per API answer. Seen in code.
- `semconvRenames` is a hand copy of the Flink `Semconv.RENAMES`, kept in step by a test. Seen in code.

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: the handlers are methods of `api.Server` in `internal/api` and share `analytics_routes.go` with other stream analytics; the tables are written by a Flink job packaged in the shared `apps/flink-jobs` jar with common classes (`common/Semconv.java`, `JdbcSink`, `TelemetrySource`); retention runs in the shared `retention` job; the tables live in the platform schema.

## Decisions worth knowing

- Only keys, OTLP value types and distinct-value estimates are stored, never attribute values (`apps/services/internal/db/migrations/014_schema_drift.sql`).
- The baseline relearns: a reported change becomes part of the schema, and the acknowledgement is only the human approval record (`apps/flink-jobs/src/main/java/io/nochaos/oop/stream/schema/SubjectSchema.java`).
- Sinks write absolute values with upserts so a replay after a restore converges (`docs/decisions.md`, D34).
- The stream owns every column of `schema_changes` except `acked_by` and `acked_at` (`apps/services/internal/db/migrations/014_schema_drift.sql`).
- Change ids are 16 lowercase hex characters built in the job; the API rejects anything else before touching the database (`apps/services/internal/api/analytics_schema.go`).
