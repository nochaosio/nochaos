---
title: Alerts
description: Rules over APM, metrics, logs, events, browser sessions, heartbeats, probes and LLM calls, evaluated every 60 seconds and sent to e-mail, Slack, Discord or a webhook.
order: 13
---

An alert rule is a query, a threshold and a window, evaluated every **60
seconds** against your account's data.

## Kinds of rules

| Kind | What it measures |
|---|---|
| APM | `error_rate`, `latency_p95`, `latency_p99`, `throughput` or `apdex` of a service, optionally one operation. |
| Metrics | Any PromQL / MetricsQL expression over your metrics. |
| Logs | Any LogsQL query over your logs; the value is the number of matching lines. |
| Events | Count of events of a type, optionally matching a search. |
| Frontend (`rum`) | p75 of LCP, INP, CLS, FCP or TTFB (optionally for pages under a URL prefix), or the share of sessions with errors or rage clicks. |
| Heartbeat | Silence of a [heartbeat](/reliability/heartbeats/), in seconds. |
| Probe | `failures` in a row, `uptime` or `latency_p95` of a [synthetic probe](/reliability/synthetic-probes/). |
| LLM | `cost`, `tokens`, `calls`, `error_rate` or `latency_p95` of [model calls](/ai/llm/), for the account, a service or a model. |
| SLO | The burn rate of a [service level objective](/reliability/slos/): `page` (fast burn) or `ticket` (slow burn). It fires exactly when the SLO page shows the alert; **Notify when it breaches** on the SLO page creates it. |

![Alerts: every rule with its state, and the recent transitions.](/screens/alerts.webp)

## Anatomy of a rule

| Field | Meaning |
|---|---|
| Condition | An operator (`>`, `>=`, `<`, `<=`) and a threshold. |
| Window | The period the value is computed over, from 1 minute to 24 hours. |
| For | How long the condition must hold before firing, up to 1 hour. Absorbs short spikes. |
| Severity | `critical`, `warning` or `info`. |
| Environment | The environment the rule looks at. |
| Enabled | Disabled rules are kept but not evaluated. To silence a rule that should keep being evaluated, mute it instead (below). |

![A new rule: what to watch, the condition, name and severity, with a live preview.](/screens/alert-new.webp)

Before saving, **preview** evaluates the rule against current data and shows
the value it would have now.

## States

| State | Meaning |
|---|---|
| OK | The condition is false. |
| Pending | The condition is true, for less time than **For**. |
| Firing | The condition has held for at least **For**. |
| No data | The query returned nothing, for example a service with no traffic. |
| Error | The query failed; the detail is on the rule. |

Every transition is kept in the rule's history.

## Where alerts show up

Firing alerts appear on the **Alerts** page, as a counter on the bell in the
top bar and on the Overview. To be told outside the portal, add a channel in
**Settings › Notifications**: e-mail, Slack, Discord or any HTTPS webhook,
filtered by severity and environment. Each channel gets a message when a rule
starts firing and another when it resolves. See
[Notifications](/respond/notifications/).

## Muting

While you work on the cause, or during a deploy, open the alert and pick
**Mute notifications** (1 hour to 7 days). The rule keeps being evaluated and
recording its history; only the messages are held back. The Alerts list
filters muted and disabled rules apart.

## Examples

Error rate of checkout above 5% for two minutes:

| Kind | Service | Metric | Condition | Window | For |
|---|---|---|---|---|---|
| APM | `checkout` | `error_rate` | `> 0.05` | 5 min | 2 min |

A disk filling up, from host metrics:

```text
max by (host_name) (system_filesystem_utilization_ratio) * 100
```

with condition `> 90`, window 5 min, for 10 min.

Payment failures from events: kind Events, type `payment.failed`, condition
`> 20`, window 5 min.

## Limits

Each account has a number of alert rules (heartbeats count as rules), shown on the
Alerts page. Members, admins and the owner can create and edit rules; viewers
can see them and preview.
