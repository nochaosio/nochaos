---
title: "Alerts"
description: "Alert rules over traces, metrics, logs, events, browser data, probes, LLM calls and SLOs, heartbeats and notification channels."
order: 1
---

The user writes alert rules over traces, metrics, logs, events, browser data, probes, LLM calls and SLOs, and sees their state and history. Heartbeats are rules that fire when a job stops pinging a URL. Notification channels (e-mail, Slack, Discord, generic webhook) tell people when a rule changes state.

## At a glance

| | |
|---|---|
| Module id and flag | `alerts`, `module.alerts`, on by default |
| Menu | Respond: Alerts (`/alerts`). Reliability: Heartbeats (`/heartbeats`). Settings, Organization: Notifications (`/notifications`, listed in `SETTINGS_NAV`, not in the manifest) |
| Portal | `apps/portal/src/pages/Alerts.jsx`, `AlertEditor.jsx`, `AlertDetail.jsx`, `Heartbeats.jsx`, `Notifications.jsx`, `apps/portal/src/components/AlertsCode.jsx`, `apps/portal/src/lib/alerts.js`, `alertgroups.js`, `alertsummary.js`, `alertscode.js` |
| API | 17 routes in the manifest under `/api/alerts`, `/api/heartbeats`, `/api/notification-channels`, plus 2 public ping routes (`GET` and `POST /api/heartbeats/{token}/ping`) |
| Backend code | `apps/services/internal/alerts`, `apps/services/internal/notify`, `apps/services/internal/api/alerts.go`, `alerts_heartbeats.go`, `alerts_routes.go`, `notifications.go` |
| Processes | `apps/services/cmd/api` (rules, channels, pings, preview), `apps/services/cmd/alerter` (evaluation and delivery) |
| Background jobs | In the alerter (not in `jobs.go`): one evaluation loop per shard every `INTERVAL` (60 s), the notification worker every 5 s, history prune every hour |
| Stream jobs (Flink) | none |
| Storage | PostgreSQL: `alert_rules`, `alert_states`, `alert_history`, `heartbeats`, `notification_channels`, `notification_outbox`, and `job_runs` (shared) for the shard claims. Telemetry is read from the tenant's VictoriaMetrics, VictoriaLogs and ClickHouse |
| Open-source tools | PostgreSQL (manifest). Evaluation also queries VictoriaMetrics, VictoriaLogs and ClickHouse |
| Needs modules | none to exist. A rule of kind apm, metrics, logs, events, rum, probe, llm or slo runs only while that module is on (`apps/services/cmd/alerter/modules.go`) |
| Tests | 16 Go test files, 3 portal test files, e2e suite `e2e/suites/beats` (heartbeats only) |

## Write path

```mermaid
flowchart LR
  user["Portal or config as code"] --> api["API alerts.go"]
  api --> rules[("alert_rules")]
  cron["Tenant job"] --> ping["GET or POST /api/heartbeats/{token}/ping"]
  ping --> hb[("heartbeats")]
  rules --> alerter["cmd/alerter Engine.Cycle"]
  alerter --> stores["Tenant stores and PostgreSQL"]
  alerter --> state[("alert_states, alert_history")]
  alerter --> outbox[("notification_outbox")]
  outbox --> worker["notify.Worker"]
  worker --> chan["E-mail, Slack, Discord, webhook"]
```

- `alertCreate` and `alertUpdate` (`internal/api/alerts.go`) validate the rule (`Rule.Validate` in `internal/alerts/rule.go`) and, for metrics and logs rules, run the query once (`CheckQuery` in `check.go`) so a parse error is refused on save. `Store.Create` enforces the plan limit `max_alert_rules`.
- `heartbeatPing` (`alerts_heartbeats.go`) records a ping. The `hb_` token in the URL is the only credential. It is rate limited to 600 per minute per client IP.
- `cmd/alerter/main.go` splits tenants in `SHARDS` (default 4) by a hash of the tenant id. Per shard and interval one replica wins a PostgreSQL advisory lock and a `job_runs` claim, then runs `Engine.Cycle` (`internal/alerts/engine.go`).
- `Evaluator.Evaluate` (`eval.go`) runs one query per rule against the rule's tenant only. `Next` (`state.go`) is the state machine: ok, pending, firing, nodata, error.
- `Store.Save` (`store.go`) writes the state, a history row on a state change, and one outbox row per matching channel, all in one transaction.
- `notify.Worker` (`internal/notify/worker.go`), started inside the alerter, claims outbox rows with SKIP LOCKED, sends them and retries with backoff.

## Read path

```mermaid
flowchart LR
  page["Alerts.jsx, AlertDetail.jsx, Heartbeats.jsx"] --> api["GET /api/alerts, /summary, /history, /api/heartbeats"]
  api --> gate["Module gate auth_modules.go"]
  gate --> store["alerts.Store List, Get, History"]
  store --> pg[("alert_rules, alert_states, alert_history, heartbeats")]
  editor["AlertEditor.jsx"] --> preview["POST /api/alerts/preview"]
  preview --> eval["Evaluator.Evaluate"]
  eval --> tenant["Tenant VictoriaMetrics, VictoriaLogs, ClickHouse"]
```

- Lists, detail, summary and history read only PostgreSQL through `alerts.Store`. The API does not query telemetry for them: the state shown is the one the alerter saved.
- `alertPreview` evaluates an unsaved rule once, with a 15 s timeout, with the same `Evaluator` the alerter uses. For apm rules it also returns the generated PromQL.
- `heartbeatsList` joins heartbeat rules with their token and last ping. A shared read-only session never gets the tokens.
- `channelsList` (`notifications.go`) returns channels without their URL or address, only `url_hint`.
- The MCP tools `list_alerts`, `get_alert_summary` and `get_alert_history` are defined in `apps/services/internal/mcp/tools.go`.

## Data

- `alert_rules`: one row per rule. Key columns: `tenant_id`, `kind`, `config` (jsonb), `op`, `threshold`, `window_s`, `for_s`, `severity`, `environment`, `enabled`, `muted_until`. Nine kinds: apm, metrics, logs, events, rum, heartbeat, probe, llm, slo.
- `alert_states`: current state per rule (`state`, `value`, `since`, `last_eval`, `message`, `last_notified_at`). An unchanged state is rewritten at most every 5 minutes (`Engine.StateRefresh`).
- `alert_history`: one row per state change. Pruned after 30 days by the alerter.
- `heartbeats`: one row per heartbeat rule (`slug`, token, `last_ping_at`). Deleted with its rule.
- `notification_channels`: destination sealed with AES-256-GCM in `url_enc` (key `NOTIFY_KEY`, bound to tenant and kind). At most 20 per account.
- `notification_outbox`: one row per transition and channel. Delivered and given-up rows are kept 7 days.
- Limits in code: window 60 s to 24 h, `for` up to 1 h, query up to 2000 characters, mute up to 30 days.

## When something is down

- A query that fails moves the rule to `error`. It is never read as ok (`state.go`).
- No data while firing keeps the rule firing. No data otherwise is `nodata`.
- A cycle never runs longer than its interval. Rules it did not reach go first on the next cycle (`engine.go`).
- A slow tenant takes at most `TENANT_WORKERS` (4) workers, so other tenants keep being evaluated.
- Without `NOTIFY_KEY` the notification worker does not start and no channel can be created. Without `SMTP_ADDR` e-mail channels cannot deliver.
- A failed delivery is retried after 1 min, 5 min, 15 min, 1 h, 3 h and 12 h, then given up. The channel shows the last error.
- Without `FLAGS_URL` the alerter runs every rule (no module gate).
- Rules of tenants whose status is not `active` or `grace` are not evaluated (`Store.DueShard`).
- If the alerter is not running, states stop changing. The API still serves the last saved state. Not verified: whether the portal warns about a stale `last_eval`.

## Maturity

Score: 4 of 5 (Alerts list 4, Alert editor 4, Alert preview and mute 4, Notification channels 4, Heartbeats 4).

What works: filters, search and activity on the list. Nine kinds in the editor, broken PromQL and LogsQL refused on save. Preview counts exact. E-mail channel created in the UI, test message received, a real firing alert delivered by the alerter. Heartbeat ping, silence, firing and recovery.
What is left:
- A muted firing rule is not counted as muted in the list.
- Viewers can read heartbeat ping tokens.
- No dedicated e2e suite for alert rules or channels; `e2e/suites/beats` covers heartbeats only. `e2e/suites/integrations/README.md` still marks outbound notification channels as a gap check. Seen in code.
- Signed webhooks (HMAC) and Telegram are listed as next in `docs/notifications.md`.

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: the handlers are methods of `api.Server` in `internal/api`. `cmd/alerter` imports `internal/api` for `SLOAlerts`. `internal/alerts` imports `notify`, `rumstore`, `llm`, `redq` and `backends`, and takes probe and SLO sources as interfaces. `alert_rules` is shared: the probe, slo, llm and rum kinds of other modules live in it, and `incidents` reads it directly.

## Decisions worth knowing

- Alerts are evaluated inside the platform, with rules, state and history in PostgreSQL (D25 in `docs/decisions.md`).
- Notifications use a transactional outbox written in the same transaction as the state change: a restart loses nothing, delivery is at least once (`apps/services/internal/db/migrations/033_notifications.sql`).
- The APM query uses the same formulas as the portal (`redq`), so an alert and the screen it links to do not disagree (`apps/services/internal/alerts/eval.go`).
- A heartbeat that never pinged is "no data", so a rule created before the first run of its job does not fire (`docs/heartbeats.md`).
- Slack and Discord channels accept only the provider's own webhook host and path shape, and generic webhooks may not name private addresses (`apps/services/internal/notify/notify.go`, `webhook.go`).
