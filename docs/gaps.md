# Gaps against New Relic, Datadog and Dynatrace

A map, made on 2026-11-20, of what the three big observability products
offer that nochaos did not, what was built to close the main gaps and
what is still missing. Every module built here is behind its own flag
(`module.<name>`, docs/modules.md), off by default, and on for the tester
and demo accounts in the cluster.

Sources for the vendor columns are their public product documentation
(Datadog docs, New Relic docs, Dynatrace docs) as of 2026; "yes" means the
feature is part of the product, not an add-on of a partner.

## What was built

| Gap | New Relic | Datadog | Dynatrace | nochaos now | Module |
| --- | --- | --- | --- | --- | --- |
| Dashboard variables (pick a service, a host, a country for every panel) | template variables | template variables | dashboard variables | `$name` in any panel query, values from a fixed list, a PromQL label or a logs/events query, All, `?var-x=` links | templates |
| Ready-made dashboards | quickstarts | out of the box dashboards | ready-made dashboards | gallery of 6 (Service health RED, Hosts, Kubernetes, Logs by service, Business KPIs, Product funnel) | templates |
| Dashboard as code, copy between accounts | JSON import/export | JSON import/export | JSON | export and import JSON (`nochaos_dashboard: 1`) | templates |
| Wall screens | TV mode | TV mode | kiosk mode | TV mode: full screen, 30 s refresh, Escape leaves | templates |
| Funnels over events | `funnel()` in NRQL | product analytics funnels | session funnels (DEM) | `funnel(user_id, WHERE ..., WHERE ...)` in the query language and a funnel builder page (ClickHouse `windowFunnel`) | analytics |
| Share of matching rows | `percentage()` | formulas | DQL `countIf` | `percentage(count(), WHERE ...)` | analytics |
| Conditional aggregation | `filter()` | formulas | DQL | `filter(sum(amount), WHERE ...)` | analytics |
| Period over period | `COMPARE WITH` | timeshift functions | timeshift | `COMPARE WITH 1 day AGO` (series moved onto the current range, tables get previous value and change %) | analytics |
| Anomalies without rules | applied intelligence baselines | Watchdog | Davis AI | every service's throughput, error rate and p95: last 15 min against a robust 24 h baseline (median and MAD), three sensitivities | anomalies |
| Incident management | issues, incident intelligence | incident management | problems | incidents with SEV1-4, status, commander, services, linked alerts with live state, timeline of every change and notes, MTTR | incidents |
| Ownership of services | entity tags, teams | software catalog | ownership | catalog of every service seen in APM plus typed ones: team, owner, tier, lifecycle, on-call, runbook, repo, chat | catalog |
| Production readiness | service levels, scorecards | scorecards | none built in | scorecard of 9 rules (owner, tier, on-call, runbook, repo, description, traces, SLO, alert) | catalog |
| Investigations and postmortems | notebooks | notebooks | notebooks | notebooks: markdown and live query cells, own time range | notebooks |

The demo shop data of `cmd/loadgen` now walks users through `page.view`,
`cart.add`, `checkout.started` and `checkout.completed` with a `user_id`, a
batch apart, so funnels have something real to count.

## Measured on make dev (2026-11-20)

| What | Result | Kind |
| --- | --- | --- |
| Funnel of 4 steps over 24 h of demo events | 135 users, 104, 70, 53 (39.3 % end to end), answered in 4 ms | measured |
| `percentage()`, `filter()`, `COMPARE WITH` on logs and events | each answers 200 with the expected columns | measured (tests/gaps smoke) |
| Every panel of the 6 templates with their default variables | all 200 | measured |
| Anomaly detector on synthetic series | spike of 0.30 over a 0.01 error rate flagged, noise and old spikes not flagged | unit tests (internal/anomaly) |
| Anomalies on a store with under an hour of data | nothing flagged, signals reported as learning | measured |

## Second round (2026-11-22): dashboard freedom and production readiness

| Gap | New Relic | Datadog | Dynatrace | nochaos now |
| --- | --- | --- | --- | --- |
| Charts over traces in dashboards | NRQL `FROM Span` | trace metrics, APM queries | DQL `fetch spans` | `FROM spans` in the query language: any span or resource attribute, duration in ms, `error`, `status`, `kind` |
| Math between aggregations | NRQL arithmetic | formulas `a / b` | DQL expressions | `sum(amount) / count() AS ticket`, `100 * count() / uniq(user_id)` |
| Rates | `rate()` | `per_minute()` | `rate` | `rate(count(), 1 minute)` |
| Raw rows on a dashboard | `SELECT field FROM Log` | log stream widget | logs table | `message, service FROM logs`, `* FROM spans`, list panel |
| Widget types | billboard, gauge, pie, table, markdown | query value, gauge, pie, toplist, note | single value, gauge, pie, markdown | number, gauge, pie, bars over time, ranking bars, table, list, funnel, markdown text |
| Thresholds and scale | billboard thresholds | conditional formatting, markers | thresholds | up to 5 thresholds (color numbers, gauges, cells; dashed lines on charts), min and max |
| Second factor | MFA | 2FA | MFA | TOTP with recovery codes, owner can require it (docs/security.md) |
| Audit log | audit events (NrAuditEvent) | audit trail | audit logs | Settings > Audit log, CSV export, 400 days (docs/audit.md) |
| No-data and repeated notifications | loss of signal, renotify | no data, renotify | | `notify_on` (firing, nodata, error), `renotify_every_s` (docs/notifications.md) |
| Routing an alert to some channels | workflows | `@channel` per monitor | alerting profiles | `channel_ids` per rule |
| SLO burn alerts | SLI alerts | SLO alerts | SLO alerts | alert kind `slo` (page or ticket burn) |

Production readiness in the same round (issues #94, #95): expired temporary
accounts refused with 403 before Kafka, plain HTTP redirected to HTTPS with
HSTS, Envoy retries towards the ingest gateways, Stripe Checkout collects the
CPF/CNPJ and billing address, a fresh trace opens as "still being stored".

## Still missing

Ordered by how often a team moving from one of the three would miss it.

| Gap | Who has it | Note |
| --- | --- | --- |
| Continuous profiling | all three | needs a pprof/OTel profiles pipeline and storage |
| Log pipelines and metrics from logs | all three | parse, enrich, drop and count at ingestion (collector processors) |
| Database monitoring (query samples, explain plans) | all three | agent work per database |
| Anomaly alerts (notify on an anomaly, not only see it) | all three | next step for the anomalies module: an alert kind `anomaly` in cmd/alerter (the `slo` kind shows the pattern) |
| Seasonal baselines (same hour last week) | Datadog, Dynatrace | the baseline is the last 24 h; weekly seasonality needs 7+ days per series |
| Root cause across services | Dynatrace Davis, Datadog Watchdog RCA | correlate anomalies along the service map |
| Automation workflows (runbooks that act) | all three | e.g. restart, scale, open a ticket on an incident |
| Status pages | Datadog, New Relic (via partners) | public page fed by probes and incidents |
| Mobile RUM, crash reporting | all three | browser RUM only today |
| CI visibility, security posture, network monitoring | Datadog, Dynatrace | separate products |
| Public dashboard links | Datadog, New Relic | read-only shared boards (replay already has share links) |
| Several queries per panel, formulas across sources | Datadog, Dynatrace | today one query per panel; math works inside one query |
| Drag and resize layout | all three | panels move up and down and take a third, half or the whole row |
| Scheduled dashboard reports (PDF by e-mail) | all three | |
| Heatmaps and histograms | all three | |

## Turning a module on

```sh
# one account (nochaos-admin ships in the services image)
nochaos-admin module-optin -tenant <id> -module incidents
```

or a targeting rule in `infra/flags/modules.flagd.json`. `make dev`
turns every module on. `tests/gaps-ui.mjs` checks the screens in a browser.
