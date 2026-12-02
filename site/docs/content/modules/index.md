---
title: Modules and maturity
description: Every module of nochaos, what it does, how mature it is and what is left. Each one links to its architecture.
order: 0
---

## Maturity

Scores come from the test campaign of 2026-11-23 (`docs/maturity.md`): tests
driven in a real browser, with the numbers on screen checked against
telemetry the testers sent. A module with several screens takes the score
of its weakest one.

| Score | Meaning |
|---|---|
| 1 | Broken or unusable |
| 2 | Partly works: major bugs or wrong data |
| 3 | The core flow works; notable gaps |
| 4 | Solid; minor issues only |
| 5 | Production ready |

Where the modules are: 1 at 5, 9 at 4, 8 at 3, 1 at 2, 1 at 1, 5 not assessed.

## Respond

| Module | What it is | Maturity | Most important thing left | Migration |
|---|---|---|---|---|
| [Alerts](/modules/alerts/) (`alerts`) | Alert rules over traces, metrics, logs, events, browser data, probes, LLM calls and SLOs, heartbeats and notification channels. | 4 of 5 | A muted firing rule is not counted as muted in the list | step 1 of 5: manifest |
| [Anomalies](/modules/anomalies/) (`anomalies`) | Every service judged without rules for unusual throughput, error rate, latency, silence or telemetry volume. | 3 of 5 | No alert from an anomaly | step 1 of 5: manifest |
| [Incidents](/modules/incidents/) (`incidents`) | Incident management with severity, status, commander, timeline, linked alerts and services. | 3 of 5 | No "declare incident" from an alert | step 1 of 5: manifest |

## APM

| Module | What it is | Maturity | Most important thing left | Migration |
|---|---|---|---|---|
| [APM](/modules/apm/) (`apm`) | Services, service map, traces, errors and failure patterns computed from spans. | 3 of 5 | Errors page is silently empty when the stream jobs are not running | step 1 of 5: manifest |
| [Service catalog](/modules/catalog/) (`catalog`) | Owner, team, tier, runbook and a 9-check readiness scorecard for every service, merged with the services seen in APM. | 3 of 5 | Owner and team are not shown on the service page | step 1 of 5: manifest |
| [Deployments](/modules/deployments/) (`deployments`) | New versions of a service found from service.version on spans, with a regression verdict per operation. | 3 of 5 | Latency quantiles are coarse (about 35 % off on p50 in the campaign) | step 1 of 5: manifest |

## Infrastructure

| Module | What it is | Maturity | Most important thing left | Migration |
|---|---|---|---|---|
| [Infrastructure](/modules/infrastructure/) (`infrastructure`) | Hosts and Kubernetes views over OTLP metrics from the customer's OpenTelemetry Collector. | 3 of 5 | Kubernetes has no drill-down into a pod (score 3; Hosts scores 4) | step 1 of 5: manifest |

## Explore

| Module | What it is | Maturity | Most important thing left | Migration |
|---|---|---|---|---|
| [Funnels](/modules/analytics/) (`analytics`) | Funnel builder over business events, plus funnel(), percentage(), filter() and COMPARE WITH in the query language. | 3 of 5 | Funnels are saved only in the browser | step 1 of 5: manifest |
| [Events](/modules/events/) (`events`) | Business events sent as JSON lines, stored in the tenant's ClickHouse, with search, facets, a histogram and a read-only SQL console. | 4 of 5 | Raw ClickHouse errors reach the user | step 1 of 5: manifest |
| [Telemetry flow](/modules/flow/) (`flow`) | A shared lab, proxied at /flow-lab/, to capture a slice of a synthetic telemetry stream and run Flink SQL on it. | 1 of 5 | The lab is a separate app; the page waits 30 s before saying it is unavailable | step 1 of 5: manifest |
| [Logs](/modules/logs/) (`logs`) | Log explorer (LogsQL over the tenant's VictoriaLogs) and log patterns mined from the stream by a Flink job. | 3 of 5 | Log patterns (3): bare 404 page, no freshness signal without Flink | step 1 of 5: manifest |
| [Metrics](/modules/metrics/) (`metrics`) | Metrics explorer that runs PromQL and MetricsQL over the tenant's VictoriaMetrics. | 4 of 5 | No open item in docs/maturity.md | step 1 of 5: manifest |

## Dashboards

| Module | What it is | Maturity | Most important thing left | Migration |
|---|---|---|---|---|
| [Dashboards](/modules/dashboards/) (`dashboards`) | Native dashboards on a grid with PromQL and query-language panels, stars and version history; core, no flag. | 4 of 5 | formulas only on time series | step 0 of 5: core, no manifest |
| [Notebooks](/modules/notebooks/) (`notebooks`) | Investigation notebooks with markdown cells next to live query cells. | not assessed | no end-to-end suite under e2e/suites | step 1 of 5: manifest |
| [Dashboard templates](/modules/templates/) (`templates`) | A gallery of ready-made dashboards plus dashboard variables, JSON import and export, and TV mode. | not assessed | no end-to-end suite under e2e/suites | step 1 of 5: manifest |

## Reliability

| Module | What it is | Maturity | Most important thing left | Migration |
|---|---|---|---|---|
| [SLOs](/modules/slo/) (`slo`) | Service level objectives with error budgets and multiwindow burn-rate alerts, computed over per-minute SLI rollups. | 4 of 5 | No open item in docs/maturity.md | step 1 of 5: manifest |
| [Synthetic probes](/modules/synthetics/) (`synthetics`) | HTTP, TCP, ICMP and DNS probes run by the platform against the account's endpoints, with reusable probe modules. | 4 of 5 | No open item in docs/maturity.md | step 1 of 5: manifest |

## Frontend

| Module | What it is | Maturity | Most important thing left | Migration |
|---|---|---|---|---|
| [Web vitals](/modules/rum/) (`rum`) | Real user monitoring with Web Vitals, pages, errors and the session list of a web frontend. | 4 of 5 | no open gap listed in docs/maturity.md | step 1 of 5: manifest |

## AI observability

| Module | What it is | Maturity | Most important thing left | Migration |
|---|---|---|---|---|
| [AI observability](/modules/llm/) (`llm`) | Cost, tokens, latency and agent runs of LLM calls read from GenAI spans, with prices and a budget. | 4 of 5 | LLM prices are not a configuration-as-code kind | step 1 of 5: manifest |

## Platform

| Module | What it is | Maturity | Most important thing left | Migration |
|---|---|---|---|---|
| [Ingestion](/modules/ingestion/) (`ingestion`) | The shared path of every signal, from the edge and key check through the collectors, Kafka and tenant-router to the tenant stores, with the usage stream jobs. | not assessed | Overview ingestion card reads 0 without the usage pipeline, no pipeline-not-running state | step 0 of 5: core, no manifest |
| [Internet status](/modules/internet-status/) (`internet-status`) | The official status of 28 outside services, read every 2 minutes and shown as the globe of the top bar. | not assessed | no end-to-end suite under e2e/suites | step 5 of 5: released as a plugin |
| [MCP server](/modules/mcp/) (`mcp`) | A Model Context Protocol server so AI clients can read the account, with scoped keys and an audit log. | 5 of 5 | no open gap listed in docs/maturity.md | step 1 of 5: manifest |
| [Platform](/modules/platform/) (`platform`) | The backbone, covering sign-in, accounts, roles and access profiles, feature flags, configuration as code, audit, API keys, environments, the plugin host and the job runner. | 4 of 5 | environments, privacy rules and LLM prices are not configuration kinds, no CLI | step 0 of 5: core, no manifest |
| [Session replay](/modules/replay/) (`replay`) | Playback of recorded browser sessions with public share links. | 2 of 5 | recordings are on by default (RUM_REPLAY); the edition's Limits may turn them off per organization | step 1 of 5: manifest |
| [Schema changes](/modules/schema/) (`schema`) | Attribute drift and semantic convention checks on what services send, with a human acknowledgement. | not assessed | not scored in the 2026-11-23 campaign | step 1 of 5: manifest |

## Where things are

| Module | Portal | Backend | Processes | Stream jobs | PostgreSQL tables | Stores | End-to-end suite |
|---|---|---|---|---|---|---|---|
| `alerts` | 10 files | 7 files | `alerter`, `api` | none | alert_rules, alert_states, alert_history, heartbeats, notification_channels, notification_outbox | victoriametrics, victorialogs, clickhouse | `beats` |
| `analytics` | 2 files | 4 files | `api` | none | none | clickhouse | none |
| `anomalies` | 2 files | 4 files | `api` | none | none | victoriametrics, victorialogs | none |
| `apm` | 12 files | 15 files | `api`, `tenant-router`, `alerter`, `mcp` | trace-analytics, telemetry-insights | error_groups, error_minutes, service_graph_edges_minute, failure_patterns | victoriatraces, victoriametrics, kafka | `apm` |
| `catalog` | 2 files | 2 files | `api` | none | service_catalog | victoriametrics | none |
| `dashboards` | 9 files | 4 files | `api` | none | dashboards, dashboard_stars, dashboard_versions | victoriametrics, victorialogs, victoriatraces, clickhouse | `test.mjs` |
| `deployments` | 2 files | 4 files | `api`, `mcp` | trace-analytics | deployments, deployment_operations | kafka | `apm` |
| `events` | 4 files | 8 files | `api`, `tenant-router`, `authz` | none | none | clickhouse, kafka, redis | `events` |
| `flow` | 3 files | 4 files | `api` | none | none | kafka | `flow` |
| `incidents` | 2 files | 2 files | `api` | none | incidents, incident_events | none | none |
| `infrastructure` | 2 files | 3 files | `api`, `tenant-router`, `mcp` | none | none | victoriametrics, kafka | `infra`, `linux-hosts`, `kubernetes-cluster` |
| `ingestion` | 4 files | 13 files | `authz`, `tenant-router` | usage-aggregator, telemetry-insights | usage_minute, usage_day, insights_day, insights_services, error_groups, error_minutes | kafka, redis, victoriametrics, victorialogs, victoriatraces, clickhouse | `onboarding`, `test.mjs` |
| `internet-status` | 2 files | 3 files | `api` | none | none | none | none |
| `llm` | 4 files | 5 files | `api`, `alerter` | none | llm_prices, llm_settings | victoriatraces | none |
| `logs` | 7 files | 7 files | `api`, `tenant-router`, `authz` | log-patterns | log_patterns, log_pattern_minutes, log_pattern_events | victorialogs, kafka | `logs` |
| `mcp` | 2 files | 7 files | `mcp`, `api` | none | mcp_tokens, mcp_audit | redis | `mcp` |
| `metrics` | 7 files | 5 files | `api`, `tenant-router`, `authz` | none | none | victoriametrics, kafka | `metrics` |
| `notebooks` | 2 files | 2 files | `api` | none | notebooks | none | none |
| `platform` | 19 files | 29 files | `api`, `authz` | none | users, tenants, memberships, invitations, environments, ingest_tokens, user_mfa, user_recovery_codes, access_profiles, audit_events, config_tokens, job_runs | redis | `test.mjs` |
| `replay` | 2 files | 7 files | `rum-collector`, `api` | none | rum_share_links | garage | `web` |
| `rum` | 4 files | 9 files | `rum-collector`, `api`, `alerter` | none | rum_sessions, rum_page_views | redis | `web`, `browser-rum` |
| `schema` | 2 files | 5 files | `api` | schema-drift | schema_attributes, schema_changes | kafka | `schema` |
| `slo` | 3 files | 6 files | `api`, `alerter` | trace-analytics | slos, slo_sli_minute | kafka | `slo` |
| `synthetics` | 5 files | 4 files | `prober`, `api` | none | probes, probe_modules, probe_results | none | none |
| `templates` | 3 files | 3 files | `api` | none | dashboards | victoriametrics, victorialogs, victoriatraces, clickhouse | none |

