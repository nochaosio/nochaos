# Maturity map

How ready each feature is for real paying users, scored from 1 to 5 by a
test campaign run on 2026-11-23 against `make dev STREAM=1` (Kafka and Flink
on). Every score comes from new tests written for the campaign, driven in a
real browser (headless Chromium) the way a person uses the portal, with the
numbers on screen checked against the API and against telemetry the testers
sent themselves. The repository's own suites were not used to score.

| Score | Meaning |
| --- | --- |
| 1 | Broken or unusable |
| 2 | Partly works: major bugs or wrong data |
| 3 | The core flow works; notable gaps (UX, validation, edge cases, essentials Datadog and New Relic have) |
| 4 | Solid; minor issues only |
| 5 | Production ready: correct, robust, good empty, loading and error states, permissions, responsive, fast |

"Before" is the first pass of the campaign; "after" is the retest once the
bugs it found were fixed (same day). Bugs still open are listed per feature.

## Navigation and look

| Feature | Before | After | Evidence and what is left |
| --- | --- | --- | --- |
| Menu (top bar or left sidebar) | 2 | 4 | Nine groups by intent (Home, Respond, APM, Infra, Explore, Dashboards, Reliability, Frontend, AI); hover menus; optional sidebar with pins, collapsible groups and an icon rail; 19/19 browser checks, phone included. Left: no per-user layout stored on the server. |
| Themes (Omarchy and Formal) | 4 | 4 | Formal light and dark: sans serif, rounded, sentence case. Left: some secondary pages still use monospace headings in the formal look. |

## APM and infrastructure

| Feature | Before | After | Evidence and what is left |
| --- | --- | --- | --- |
| Overview | 3 | 3 | Health numbers match the API. The ingestion card read 0 without the usage pipeline. |
| Services list and detail | 4 | 4 | 28 requests, 7 errors, 25 %, Apdex 0.75 exactly as sent; drill-downs work. Throughput averages the whole range. |
| Service map | 2 | 4 | Environment filter applied (13 nodes vs 0 for an unknown environment); Requests counts served calls (21 req/s, like Overview); error rate shown. Left: an edge between services present in several environments counts all of them. |
| Traces and waterfall | 4 | 4 | Errors-only found the exact 11 traces sent; span durations exact. Left: invalid min duration silently ignored; an unknown id waits 40 s (by design, #66). |
| Errors | 1 | 4 | With the stream jobs: 12 groups, 1.5k occurrences, trends, services. Without Flink the page is silently empty (no "pipeline not running" state). |
| Deployments | 2 | 3 | 1.0.0 to 1.1.0 detected from spans the testers sent; error rates exact (0.9 % and 20.3 % for 1 % and 20 % sent). Left: latency quantiles are coarse (p50 175 ms for spans of 120 to 140 ms, about 35 % off); the verdict needs at least 5 min of the new version and was not observed. |
| Failure patterns | 2 | 3 | 3 patterns mined with Flink; detail not deeply verified. |
| Service catalog | 3 | 3 | CRUD and permissions; editor reset bug fixed. Left: owner and team not shown on the service page. |
| Hosts | 4 | 4 | CPU, memory, disk, load exactly as sent. |
| Kubernetes | 3 | 3 | Nodes, pods, workloads; no drill-down into a pod. |
| Telemetry flow | 1 | 1 | The lab is a separate app; the page waits 30 s before saying it is unavailable. |

## Explore

| Feature | Before | After | Evidence and what is left |
| --- | --- | --- | --- |
| Log explorer (native) | 4 | 4 | Exact counts, level chips, environment, trace links, export, live tail. |
| Log explorer (Grafana) | 3 | 4 | "origin not allowed" fixed; levels and volume show (dev pipeline now derives `level` like prod). |
| Log patterns | 2 | 3 | 21 patterns mined with Flink. Left: bare 404 page, no freshness signal without Flink. |
| Metrics explorer | 3 | 4 | Environment picker added and applied to every selector (API checked: 1 series vs 0). |
| Events explorer | 4 | 4 | NDJSON ingestion, search, facets, read-only SQL (DROP/INSERT refused, 9 s limit). Raw ClickHouse errors reach the user. |
| Funnels | 3 | 3 | Correct maths; saved only in the browser, no conversion window. |
| Correlated logs | 4 | 4 | Trace and service logs tabs exact. |
| Command palette | 3 | 3 | Pages and services; no trace id or log text search. |

## Dashboards and configuration

| Feature | Before | After | Evidence and what is left |
| --- | --- | --- | --- |
| Native dashboards | 2 | 4 | Rebuilt: 24-column grid with drag and resize, full screen editor with live preview, PromQL and query-language builders, queries A-E with formulas, stat with sparkline and change, gauge, heatmap, table, zoom by dragging, shared crosshair, stars, version history with restore. 17/17 browser checks against the real API. Left: formulas only on time series; no drag between rows. |
| Query language (OQL) | 2 | 4 | `level = 'error'` matched nothing (fixed: case-insensitive, warn equals warning). |
| Configuration as code | n/a | 4 | New: YAML/JSON export, plan, apply, prune for dashboards, alert rules, heartbeats, SLOs, probes, probe modules, channels and notebooks; CI keys (`cfg_`); "As code" on dashboards and alerts. 20/20 browser checks. Left: environments, privacy rules and LLM prices are not kinds yet; no CLI. |

## Respond and reliability

| Feature | Before | After | Evidence and what is left |
| --- | --- | --- | --- |
| Alerts list | 4 | 4 | Filters, search, activity. A muted firing rule is not counted as muted. |
| Alert editor | 3 | 4 | Nine kinds; broken PromQL and LogsQL now refused on save with the backend's message. |
| Alert preview, mute | 4 | 4 | Preview counts exact (7 marker logs = 7). |
| Notification channels | 2 | 4 | E-mail channel created in the UI, test message received, and a real firing alert delivered by the alerter (5/5). A clear banner when the platform has no NOTIFY_KEY. |
| Incidents | 2 | 3 | Every update was silently dropped (fixed; status, resolve and MTTR verified). Left: no "declare incident" from an alert. |
| Anomalies | 3 | 3 | Correct after about 75 min of data; no alert from an anomaly. |
| Heartbeats | 4 | 4 | Ping, silence, firing, recovery. Viewers can read ping tokens. |
| SLOs | 3 | 4 | With Flink: SLI 93.9 % vs 99 % objective, budget, multi-window burn alerts. Deleting an SLO now removes the rules that watch it. |
| Synthetic probes and modules | 4 | 4 | Uptime matches the API; deleting a probe removes its alert rules. |

## Platform and frontend

| Feature | Before | After | Evidence and what is left |
| --- | --- | --- | --- |
| Sign-up, verify, login, reset | 4 | 4 | Lockout could be bypassed with a forged X-Forwarded-For (fixed: 429 stays). |
| Two-factor authentication | n/a | 4 | Enrol with QR, confirm, sign-in asks for the code, wrong code refused, codes single use (8/8). |
| Setup, environments, API keys, members | 4 | 4 | Revoked key refused at ingestion within 1.6 s; viewer role enforced on 8 write APIs. |
| Audit log | 3 | 4 | LLM price and settings changes audited; client address cannot be forged. |
| Data privacy | 4 | 4 | Masking verified in storage. Detectors are off by default. |
| AI / MCP | 5 | 5 | Key test finds 22 tools, environment scope enforced, revocation immediate. |
| Web vitals | 4 | 4 | p75 values match the database. |
| Session replay | 2 | 2 | Recording is off unless the installation turns replay on. |
| LLM overview, agent runs, prices | 4 | 4 | Cost maths exact ($1.80 for the sample); loops flagged. |

## Architecture and scale

Fixed in the same campaign (docs/architecture.md, "Background jobs and
replicas"): background jobs run once per interval across replicas
(`job_runs` claims, advisory locks), the alerter is sharded and fair per
tenant and evaluates each rule once per interval, notification deliveries
stay inside their lease, SMTP and statements have deadlines, mail goes
through a bounded queue, stream tables are pruned and indexed, and the
tenant status check is cached. Still open: the per-session query limit is
per API replica, and Grafana trusts the auth-proxy header behind a
NetworkPolicy.
