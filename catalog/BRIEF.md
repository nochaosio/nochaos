# Brief: document one module of nochaos from its code

Repository root: /home/apolzek/Workdir/github.com/nochaosio/nochaos
(nochaos is an OpenTelemetry-native observability platform: Go services in
apps/services, React portal in apps/portal, Flink jobs in apps/flink-jobs.)

For EACH module you were given, write exactly two files and nothing else:

1. docs/modules/<id>.md   (architecture page, template below)
2. catalog/modules/<id>.yaml (catalog entry, schema below)

Do not edit any other file. Do not run docker, tests, builds or git commands
that change anything. Read-only investigation (grep, sed, cat, ls).

## Rules

- Write only what the code shows. If you could not verify something, write
  "not verified" instead of guessing. No marketing words.
- Every path you write must exist (check with ls). Paths are relative to the
  repository root.
- English. Never use the middle dot character (U+00B7). No emoji.
- Short sentences, plain words. A maintainer who never saw the module must
  understand it in five minutes.
- Mermaid diagrams: `flowchart LR`, node ids without spaces, labels in
  quotes when they contain punctuation. Keep each under 12 nodes.

## Where to look

- apps/services/plugins/<id>/plugin.yaml: the module's routes, flag default,
  menu, config kinds, MCP tools, alert kinds, tools, required capabilities.
  (internet-status is the first plugin with its code there too;
  dashboards and the platform core have no manifest.)
- apps/services/internal/api/auth_modules.go (moduleRoutes: path prefix to module)
  and the *_routes.go files: which handler serves each route.
- apps/services/internal/api/*.go handlers, apps/services/internal/<pkg> packages,
  apps/services/cmd/<binary> binaries, apps/services/internal/api/jobs.go (background jobs).
- apps/services/internal/db (PostgreSQL migrations: find the tables the module owns).
- apps/portal/src/lib/nav.js, apps/portal/src/lib/features.js (MODULE_PATHS),
  apps/portal/src/pages, apps/portal/src/components, apps/portal/src/lib.
- apps/flink-jobs/src/main/java/io/nochaos/oop/stream/* and apps/flink-jobs/submit-jobs.sh.
- dev/compose.yaml and infra/charts/tenant-stack: which open-source tool stores what.
- e2e/suites/* (end-to-end suites), tests next to the code (*_test.go, *.test.js).
- docs/maturity.md (scores 1 to 5 from a test campaign on 2026-11-23, use the
  "After" column and the "what is left" text), docs/architecture.md, docs/<topic>.md.

## Template for docs/modules/<id>.md

```
# <Name>

<Two or three sentences: what the user gets from this module.>

## At a glance

| | |
|---|---|
| Module id and flag | `<id>`, `module.<id>`, on or off by default |
| Menu | <group>: <items with paths> |
| Portal | <page files> |
| API | <number> routes under <prefixes> |
| Backend code | <files and packages> |
| Processes | <binaries that take part> |
| Background jobs | <names and interval, or none> |
| Stream jobs (Flink) | <job names, or none> |
| Storage | <PostgreSQL tables; which store holds the telemetry> |
| Open-source tools | <tools> |
| Needs modules | <ids or none> |
| Tests | <unit test files count, e2e suite path or none> |

## Write path

<mermaid flowchart: how data this module shows gets into the platform>

<3 to 6 lines explaining the steps, naming files.>

## Read path

<mermaid flowchart: from a click in the portal to the store and back>

<3 to 6 lines explaining the steps, naming files.>

## Data

<What is stored, where, key columns or series names, retention if the code sets one.>

## When something is down

<What the code does when a dependency fails or the stream jobs are not running. Only what you verified.>

## Maturity

Score: <n of 5, from docs/maturity.md, or "not assessed">.

What works: <from docs/maturity.md evidence>
What is left:
- <gaps from docs/maturity.md>
- <gaps you saw in the code: missing tests, TODOs, hard limits. Say "seen in code".>

Migration to a plugin: step 1 of 5 (manifest only), unless stated otherwise.
What blocks the next step: <imports of internal/api, shared tables, shared Flink job... what you saw>

## Decisions worth knowing

<Up to 5 bullets taken from code comments or docs, with the file.>
```

## Schema for catalog/modules/<id>.yaml

```yaml
id: <id>
name: <Name>
summary: <one sentence>
flag_default: true | false | none      # none = core, no flag
menu:
  - {group: <group label>, label: <label>, path: <path>}
portal: [<paths of pages, components and lib files that belong to it>]
backend: [<paths of Go files or package directories>]
binaries: [<apps/services/cmd/... directories>]
jobs: [<background job names from jobs.go>]
flink_jobs: [<job names>]
storage:
  postgres_tables: [<table names>]
  stores: [<victoriametrics | victorialogs | victoriatraces | clickhouse | garage | redis | kafka>]
tools: [<open-source tools>]
depends_on: [<module ids>]
tests:
  unit: [<paths of test files>]
  e2e: [<paths under e2e/suites>]
docs:
  internal: docs/modules/<id>.md
  topic: [<other docs/*.md about it>]
maturity:
  score: <1 to 5, or null>
  assessed: "2026-11-23" | null
  left: [<short strings>]
migration_step: 1
```

Use `[]` for empty lists. Every path listed must exist.

## Your final message

One line per module: id, score, and the single most important thing left.
Nothing else.
