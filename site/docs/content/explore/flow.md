---
title: Telemetry flow
description: Pick a slice of a live telemetry stream, run Flink SQL on it and watch the result change, with every output row traceable to the events behind it.
order: 18
---

Telemetry flow is a debugger for telemetry in motion. You choose a slice of
the stream (an environment, a service, resource attributes such as a
Kubernetes namespace or a host, and a condition), then either **capture** a
frozen snapshot of it or **stream** it through a continuous Flink job, and
write SQL over it. Click an output row to see the events that produced it.

It answers questions the explorers are slow at: "which routes of checkout
return 5xx in the last minute, and from which pods?", "what is the p95 of
this endpoint right now, split by version?", "is the filter I am about to
put in an alert rule selecting what I think it selects?".

> [!NOTE]
> Telemetry flow is **off by default** and in evaluation: ask us to turn it
> on for your account. It appears in the main menu as **Telemetry flow**,
> under Overview and Alerts. Today it runs over a shared lab stream fed by a
> generator of 20 synthetic services (`prod` and `staging`), not over your
> account's telemetry.

## Choose the slice

Every filter field is optional, but at least one must be set. Events that
do not match are dropped inside Flink **before** the SQL, so they cost no
query budget.

| Field | Matches |
| --- | --- |
| env | `deployment.environment.name` of the resource, exact |
| service.name | `service.name` of the resource, exact |
| Resource attributes | any attributes of the event's OpenTelemetry resource, as `key=value` pairs separated by commas. `*` is a wildcard; quote a value with a comma (`team='a,b'`). Every pair must match. |
| Condition | a predicate over columns and attributes (below) |

Examples of resource attributes:

```text
k8s.namespace.name=shop
host.name=web-*, cloud.region=sa-east-1
service.namespace=payments, service.version=2.*
```

Resource attributes look only at the resource, never at a span, log or
metric point attribute with the same key: `host.name=web-1` selects what
runs on that host even if a span carries its own `host.name`.

### Condition

```text
status_code >= 500
attributes.http.route LIKE '/v1/%' AND duration_ms > 300
severity IN ('ERROR', 'FATAL') OR span_status = 'ERROR'
resource.k8s.deployment.name = 'checkout' AND NOT (service = 'api-gateway')
body ILIKE '%timeout%'
```

| Element | Syntax |
| --- | --- |
| Columns | `event_id`, `event_time`, `service`, `signal`, `metric`, `value`, `duration_ms`, `status_code`, `environment`, `trace_id`, `span_id`, `severity`, `span_status`, `body` |
| Attributes | `attributes.key`, for example `attributes.http.route` (resource and record attributes together; the record wins on the same key) |
| Resource only | `resource.key`, for example `resource.k8s.namespace.name` |
| Comparison | `=` `!=` `<` `<=` `>` `>=` |
| Text | `LIKE` (`%` and `_`), `ILIKE`, `REGEXP 'expression'` |
| Sets | `IN ('a', 'b')`, `BETWEEN 100 AND 500`, `IS NULL`, `IS NOT NULL` |
| Logic | `AND`, `OR`, `NOT`, parentheses |

A comparison with a missing value is false: test it with `IS NULL`. The
condition is checked as you type, and an error shows its position.

## Capture or stream

- **Capture** reads the stream from now (or from up to 5 minutes back) and
  keeps the first matching events, up to the event, size and time limits.
  Run as many queries as you like over the same snapshot for 5 minutes.
- **Stream** starts a continuous Flink job. **Apply filter live** changes
  env, service.name, resource attributes or condition inside the running job
  without restarting it; add `filter_version` to a `GROUP BY` to keep the
  results before and after apart. Changing the SQL starts a new job that
  replays the session from its start.

The SQL table is `telemetry`, with the columns above plus `attributes` as a
JSON string (`JSON_VALUE(attributes, '$.http.route')`). Streaming adds
`source_offset`, `source_partition`, `filter_version` and `event_ts` for
windows:

```sql
SELECT service, JSON_VALUE(attributes, '$.http.route') AS route,
       COUNT(*) AS calls, SUM(CASE WHEN status_code >= 500 THEN 1 ELSE 0 END) AS errors
FROM telemetry
WHERE signal = 'span'
GROUP BY service, JSON_VALUE(attributes, '$.http.route')
```

**Copy link** puts the filter, the condition and the SQL in a URL you can
send to a teammate.

## Limits

| | |
| --- | --- |
| Capture | up to 10,000 events, a size cap and a duration of 3 to 60 seconds |
| Streaming session | limits on matched and scanned events, bytes, duration and state keys, shown under **Session limits** |
| Preview | 30 input events and 200 output rows on screen; the SQL uses every accepted event |
| Shared | one lab instance: everyone with the module sees the same streaming session and captures |
