---
title: Dashboards
description: Boards of panels over your metrics (PromQL), logs, traces and business events (a simple query language), searchable and shared by the whole account.
order: 9
---

**Dashboards** (its own section in the menu) lists your account's dashboards
and the ones provisioned for every account, with a search box over names,
descriptions, tags and sources. Click one to open it.

A dashboard is a set of panels. Each panel is **one query** (or a block of
notes) over the time range and environment chosen at the top of the page.
Panels refresh every minute.

| Source | How you write the query |
| --- | --- |
| Metrics | PromQL / MetricsQL, as in the [metrics explorer](/explore/metrics/) |
| Logs | the simple query language below |
| Spans (traces) | the simple query language below |
| Business events | the simple query language below |
| Text | markdown: notes, owners and runbook links next to the charts |

Visualizations: line, area (stacked), bars over time, bars (ranking), number,
gauge, pie, table, list of rows and text. Each panel takes a third, half or
the whole row. **Thresholds** (green, yellow, red from a value) color
numbers, gauges and table cells and draw a dashed line on charts; **min** and
**max** set the gauge scale and the chart axis.

## Create a dashboard

1. **New dashboard**, give it a name.
2. **Add panel**: pick the source, write the query (or click one of the
   examples), choose the visualization, the unit, the width (a third, half
   or the whole row) and, under **Thresholds and scale**, colors and limits. The preview runs the query as you go; Ctrl+Enter runs it again.
3. **Use this panel**, add more, reorder them with the arrows or duplicate
   one to start the next, then **Save**.

Members, admins and the owner create and edit dashboards; viewers open them.
A panel whose query has an error is refused when you save, with the position
of the error.

## The query language for logs, spans and events

If you have used New Relic's NRQL, it will look familiar:

```text
column(s) FROM logs|spans|events [WHERE ...] [BY field, field] [TIMESERIES [5m]] [LIMIT n]
field(s) FROM logs|spans|events [WHERE ...] [LIMIT n]
```

A column is an aggregation or arithmetic over aggregations. Naming fields
instead (or `*`) lists the newest matching rows, for a **List of rows** panel.

| Part | Syntax |
| --- | --- |
| Aggregations | `count()`, `sum(field)`, `avg(field)`, `min(field)`, `max(field)`, `uniq(field)`, `p50(field)`, `p75(field)`, `p90(field)`, `p95(field)`, `p99(field)`. Up to 4, each with an optional `AS name` |
| Conditions | `=` `!=` `>` `>=` `<` `<=`, `~ 'contains'`, `!~ 'does not contain'`, `IN ('a', 'b')`, `NOT IN (...)` |
| Math | `+ - * /` and parentheses between aggregations and numbers: `sum(amount) / count() AS ticket`. A division by zero leaves the value empty |
| Rate | `rate(count(), 1 minute)`: per second, minute, hour or day of each point (of the whole range in a table) |
| Rows | `message, service FROM logs` or `* FROM spans`: newest first, up to 1000 (`LIMIT`, default 100); no `BY` or `TIMESERIES` |
| Logic | `AND`, `OR`, `NOT`, parentheses |
| Group | `BY` (or `FACET`) up to 2 fields. Without `TIMESERIES` you get a table sorted by the first aggregation (top 100, or `LIMIT n`) |
| Over time | `TIMESERIES` (about 60 points over the range) or `TIMESERIES 5m` (from `1m` to `1d`) |

Fields:

| In | Friendly names | Anything else |
| --- | --- | --- |
| Logs | `service`, `level`, `message`, `env` | any field of the log as stored, for example `service.version` or `trace_id` |
| Spans | `service`, `env`, `name` (operation), `duration` (milliseconds), `error` (`true`/`false`), `status` (`'ok'`, `'error'`, `'unset'`), `kind` (`'server'`, `'client'`, `'internal'`, `'producer'`, `'consumer'`), `trace_id` | any span attribute by name, for example `http.route` or `db.system`; `resource.<key>` for a resource attribute |
| Events | `type`, `env` | any field of the event body, for example `amount`, `country` or `user.plan` |

`~` (contains) ignores case. Text goes in single or double quotes; numbers do
not. `SELECT` at the start is optional.

### Examples

```text
count() FROM logs WHERE level = 'error' BY service TIMESERIES
count() FROM logs WHERE message ~ 'timeout' AND NOT env = 'staging'
uniq(service) FROM logs
sum(amount) AS revenue, count() AS orders FROM events WHERE type = 'checkout.completed' BY country LIMIT 10
p95(amount) FROM events WHERE type = 'checkout.completed' TIMESERIES 1h
count() FROM events WHERE type = 'payment.failed' AND amount > 100 BY source
p95(duration) FROM spans WHERE kind = 'server' BY service TIMESERIES
rate(count(), 1 minute) AS "errors per minute" FROM spans WHERE error = true BY service TIMESERIES 5m
sum(amount) / count() AS ticket FROM events WHERE type = 'checkout.completed' BY country
service, name, duration, trace_id FROM spans WHERE duration > 1000 LIMIT 50
service, level, message FROM logs WHERE level = 'error' LIMIT 50
```

### Which visualization

| Query | Good visualizations |
| --- | --- |
| No `BY`, no `TIMESERIES` (one value) | Number, Gauge |
| `BY ...` without `TIMESERIES` | Table, Bars (ranking), Pie |
| `TIMESERIES` (with or without `BY`) | Line, Area, Bars over time |
| Fields instead of aggregations | List of rows, Table |

For metrics, a panel with Number, Gauge, Pie, Table or Bars runs the PromQL as an instant
query; Line and Area run it over the range. The **legend** field names each
series from its labels, for example `{{service_name}}`.

## Limits

Up to 200 dashboards per account and 30 panels per dashboard. A logs or
events query runs for at most 10 seconds: narrow it with `WHERE` or a shorter
range if it takes longer. The time range is limited by your account's retention.
