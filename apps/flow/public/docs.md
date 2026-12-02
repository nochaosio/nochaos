# How Flow works

Flow lets you investigate telemetry in two ways: keep a snapshot to query as many times as you like, or keep a query running over the events as they arrive. In both cases you choose **which events** go in (the filter) and **what to compute** on them (Flink SQL), and you see the result produced by the real engine.

## Architecture

```mermaid
flowchart TD
    A[Telemetry] --> B[OTLP receiver]
    B --> C[Kafka / 6 partitions]
    C --> D[Flink engine / separate process]
    D --> E[Snapshot]
    D --> F[Live streaming]
    E --> G[Result in the UI]
    F --> G
```

- **OTLP receiver:** receives spans, logs and metrics over the network.
- **Kafka:** stores the events so processing can resume, reread them or go back a few seconds in time.
- **Flink:** applies the filter and runs your SQL query.
- **UI:** shows a limited preview, to keep the page light, and lets you trace every row back to the events behind it.

This lab receives data from 20 fictitious resources. OTLP delivery and processing are real; there is no connection to platform data.

## Get started

Fill `env` with `prod` and `service.name` with `checkout-api`. The fields suggest the values that are arriving through ingestion. The filters are combined with AND: an event must match all of them.

Use this query to spot slow requests and errors:

```sql
SELECT service, signal, duration_ms, status_code, severity, body,
  CASE WHEN status_code >= 500 OR span_status = 'ERROR' OR severity = 'ERROR' THEN 'error'
       WHEN duration_ms > 300 THEN 'slow'
       ELSE 'normal' END AS result
FROM telemetry
```

## The filter: env, service.name and condition

Every filter field is optional, but at least one must be set:

| Field | Matches |
| --- | --- |
| `env` | `deployment.environment.name` of the resource, exact |
| `service.name` | `service.name` of the resource, exact |
| Resource attributes | any attributes of the event's OTLP **resource**, as `key=value` pairs separated by commas; `*` is a wildcard, quote a value that has a comma (`team='a,b'`). Every pair must match. Example: `k8s.namespace.name=shop, host.name=web-*, cloud.region=sa-east-1` |

Resource attributes look only at the resource, never at span, log or point attributes with the same key, so `host.name=web-1` selects what runs on that host even if a span carries its own `host.name`. Events uploaded as JSON have no separate resource: there the pairs are checked against `attributes`.

Besides those fields, the **Condition** field takes a predicate checked on every event **before** the SQL, in the same job and with the same filter version. It is how you select the slice you care about without spending budget on events you would throw away:

```text
status_code >= 500
attributes.http.route LIKE '/v1/%' AND duration_ms > 300
severity IN ('ERROR', 'FATAL') OR span_status = 'ERROR'
trace_id = '4bf92f3577b34da6a3ce929d0e0e4736'
body ILIKE '%timeout%'
signal = 'span' AND NOT (service = 'api-gateway')
```

| Element | Syntax |
| --- | --- |
| Columns | `event_id`, `event_time`, `service`, `signal`, `metric`, `value`, `duration_ms`, `status_code`, `environment`, `trace_id`, `span_id`, `severity`, `span_status`, `body` |
| Attributes | `attributes.key` or `attr.key`, for example `attributes.http.route` (resource and record attributes merged; the record wins on the same key) |
| Resource only | `resource.key`, for example `resource.k8s.namespace.name LIKE 'shop-%'` |
| Comparison | `=` `!=` `<` `<=` `>` `>=` (numeric when both sides are numbers, text otherwise) |
| Text | `LIKE` (`%` and `_`), `ILIKE` (case insensitive), `REGEXP 'expression'` |
| Sets | `IN ('a', 'b')`, `BETWEEN 100 AND 500`, `IS NULL`, `IS NOT NULL` |
| Logic | `AND`, `OR`, `NOT`, parentheses |

Comparisons with a missing value are false: use `IS NULL` to test for it. The condition is checked as you type; an error shows its position. In streaming, **Apply filter live** publishes the new condition as a barrier on every Kafka partition, without replacing the job.

## Correlation columns

Identifiers and levels are first-class columns, so spans, logs and metrics of the same request can be related without extracting JSON:

| Column | Content |
| --- | --- |
| `trace_id`, `span_id` | OTLP identifiers of spans and correlated logs |
| `span_status` | `OK`, `ERROR` or `UNSET`, from the span status |
| `severity` | `TRACE`, `DEBUG`, `INFO`, `WARN`, `ERROR` or `FATAL`, from the log |
| `body` | Log body, up to 4,000 characters |

```sql
SELECT trace_id, COUNT(*) AS events,
  SUM(CASE WHEN signal = 'span' THEN 1 ELSE 0 END) AS spans,
  SUM(CASE WHEN signal = 'log' THEN 1 ELSE 0 END) AS logs,
  MAX(CASE WHEN span_status = 'ERROR' OR severity = 'ERROR' THEN 1 ELSE 0 END) AS has_error
FROM telemetry
WHERE trace_id IS NOT NULL
GROUP BY trace_id
```

## Percentiles

An average hides the tail. `P50(x)`, `P95(x)`, `P99(x)` and `PERCENTILE(x, p)` compute **approximate** percentiles with a fixed-size histogram: the state does not grow with the number of values, so they are accepted in streaming like the other aggregates. Buckets are about 15% wide; the value is interpolated inside the bucket and clamped to the observed minimum and maximum. A single value is exact.

```sql
SELECT service, COUNT(*) AS spans,
  ROUND(P50(duration_ms), 1) AS p50_ms,
  ROUND(P95(duration_ms), 1) AS p95_ms,
  ROUND(P99(duration_ms), 1) AS p99_ms
FROM telemetry
WHERE signal = 'span'
GROUP BY service
```

## Snapshot

Choose the limits and click **Capture events**. The capture keeps the first matching events and stops when it reaches the event count, size or duration you set. You can also stop it by hand. **Start from** begins reading a few seconds or minutes in the past, using what is already stored in Kafka: useful when the problem just happened.

Then click **Run query**. Change the SQL as often as you need: every query uses the same data. A new capture replaces the previous one, which also expires after five minutes. **Export input** downloads every kept event, not only the 64 visible cards.

| Limit | Range |
| --- | --- |
| Events | Up to 10,000 |
| Size | Up to 8 MiB of normalized JSON |
| Duration | Up to 60 seconds |
| Start from | Up to 5 minutes back, within Kafka retention |
| Input preview | Up to 64 cards |

The number of visible cards does not limit the query. An aggregate over a 10,000 event snapshot uses all 10,000. **Follow live** takes the filter, condition and SQL of the snapshot to the Streaming tab.

## Live streaming

Open the **Streaming** tab and click **Start streaming**. Flink keeps consuming events and updating the result. **Stop**, highlighted in red, ends the session. Closing the browser does not stop processing.

**Change the filter:** click **Apply filter live**. The same job starts using a new filter version (env, service.name and condition) for the next events. State already built up stays.

**Change the SQL:** click **Apply SQL**. The query is validated before the switch. If the history fits the replay budget (one million events by default), a valid version starts another job and replays history from the start of the session, including filter changes. Ingestion continues during the switch. A validation error keeps the previous query running.

To separate the results of each filter:

```sql
SELECT service, filter_version, COUNT(*) AS events
FROM telemetry
GROUP BY service, filter_version
```

**Freeze last 30 s** creates a snapshot, in the other tab, with the current filter and reading started 30 seconds ago, so you can look calmly at a slice of what you just saw live.

## See the source of each row

Click a row of the streaming output:

- For queries **without aggregation**, with `event_id` in the SELECT, you see the full source event, as admitted by the filter.
- For queries **with GROUP BY** whose grouping columns appear in the output (and `window_start`, for windows), you see the three most recent events of that group and how many events it has received in this SQL version.
- When the output does not allow rebuilding the key (for example `GROUP BY UPPER(service)` without the original column), the UI explains what to add to the SELECT.

The trace memory is limited: 2,000 recent events and up to 1,000 groups with 3 samples each, reset on every SQL version. It is there for investigation, not storage.

## Time windows

The example below groups events into 10 second windows:

```sql
SELECT window_start, window_end, service, COUNT(*) AS events,
  ROUND(P95(duration_ms), 1) AS p95_ms
FROM TABLE(TUMBLE(TABLE telemetry,
  DESCRIPTOR(event_ts), INTERVAL '10' SECOND))
GROUP BY window_start, window_end, service
```

When the output has `window_start`, the UI draws bars per window above the table, one series per combination of the other text columns, up to six series and thirty windows. Windows use the event time and tolerate five seconds of delay. The watermark advances at the source, before the filter. Partitions without traffic go idle after five seconds. With no new events at the whole source, a window can stay open. Very late events can miss windows that are already closed.

## Canvas view

At **/canvas** the same three steps appear as boxes on a board, joined by connectors: **filter** (env, service.name, condition, limits and the input that passes the filter), **sql** (Flink SQL) and **output** (result, chart and export). The connectors show how many events entered the query and how many rows came out, and they animate while processing runs. Drag a box by its title to move it, drag the background to pan, use ctrl with the mouse wheel to zoom and **fit** to return to the three boxes. Box positions and sizes are kept in the browser. The **snapshot** and **live** buttons switch between the snapshot and streaming, with the same logic and limits as the panels view. On narrow screens the boxes stack vertically and the page scrolls normally.

## Read the screen

- **Input cards** show the signal of each event: spans with method, route, duration and status; logs with severity and body; metrics with name and value. The start of the `trace_id` appears when present.
- **Times** are shown in the browser time zone; the full UTC value is in the tooltip.
- **Bars** in numeric columns show the proportion to the largest visible value; cells that changed in the last update flash briefly.
- **History** keeps the last 25 queries applied in each tab, in this browser. **Attributes** lists the keys seen and inserts `JSON_VALUE(attributes, '$.key')` in the editor.
- **Copy link** builds an address with the tab, filter, condition and SQL, to share the investigation. Nobody receives data through the link, only the question.

## Understand the limits

- The UI shows up to 30 input events and 200 output rows in streaming. When the preview is partial, the screen says so.
- The JSON download holds the visible preview, not the whole processed history.
- Open **Session limits** before you start. The defaults are one hour, ten million events read, one million matches and 512 MiB read. The first limit reached ends the session and marks the preview as partial. Bytes and events read also count events that do not pass the filter.
- The lab accepts one live session at a time, plus one capture or query run.
- After a backend restart, an active session is rebuilt from the history in Kafka. If that history has expired, the session reports the error.
- Bursts of 100,000 events were tested in both modes. That is not the same as sustaining 100,000 events per second.

## Send your own data

The lab receives OTLP/HTTP JSON at `/v1/traces`, `/v1/logs` and `/v1/metrics`. In this version, accepted metrics are gauge and sum; protobuf and gRPC are not supported.

From the project folder, the example below sends three spans per second, with durations of 50, 350 and 900 ms. The last one has HTTP 503 and status ERROR:

```sh
python3 examples/ingest.py --continuous
```

To use another service and environment:

```sh
python3 examples/ingest.py --service my-service --env dev --continuous
```

Use the same values in the filter. The default generator of the 20 resources keeps running independently of this manual sender.

## Broad filters and capacity

A broad filter does not send every event to the browser. Flink processes the admitted events and the UI receives a limited preview once per second. Prefer aggregates, percentiles and windows to see volume, errors and latency; use the condition to narrow the slice before the SQL. The input preview is sampled; the aggregate uses every admitted event.

The ingestion API and the engine run in separate processes. Kafka has six partitions and the engine uses parallelism three. A filter change writes a transactional barrier on every partition; the version shows as active once all of them have moved past it. There is no global order across partitions.

This setup still uses one broker and one Flink MiniCluster in a single JVM. It is not certified for 300,000 events per second. A deployment at that scale needs a distributed cluster, replicas, per-user budgets, cardinality control and a sustained test with the real event size. Measured results are in `VALIDATION.md` in the project.

## Follow the read progress

The streaming strip shows **Incoming**, **Read**, **Backlog** and **Read delay**, with a line of the last 60 seconds next to the rates. It updates about once per second, even with the page closed.

- **Incoming:** Kafka offset growth per second. It includes control positions, so it approximates the event rate.
- **Read:** records that reached the filter per second, including those that do not match.
- **Backlog:** Kafka positions not yet seen by the filter, summed across partitions. It measures the whole topic, before the filter, and can include small gaps from control records.
- **Read delay:** time between the Kafka write and the last filter read. It does not use the clock sent in the OTLP event.

These numbers do not confirm that the SQL finished producing output. A window can wait for the watermark even with an empty backlog. Hover the preview caption to see how long ago the output changed. If measurement fails or goes more than five seconds without an update, the UI shows it as unavailable. Stopped sessions do not show old rates as current.

## Protect aggregations

In **Session limits**, set **Group keys** before you start. The default is 10,000 combinations, with up to 8 MiB of keys. The limit covers all partitions together. Events with repeated keys keep being processed; a new key that would exceed the budget ends the session explicitly, keeping the partial preview.

The counter is conservative: it uses the input columns of the grouping expressions and accumulates per SQL version. For example, `GROUP BY LOWER(service)` can count `API` and `api` separately, even though the result merges them. It can also count combinations that a SQL `WHERE` would drop. In TUMBLE windows it counts the window interval plus the other keys; old combinations are not removed from the budget. This avoids dropping state silently and changing the meaning of the query.

Transformations, filters, `COUNT`, `SUM`, `AVG`, `MIN`, `MAX`, `P50`, `P95`, `P99`, `PERCENTILE` and TUMBLE windows from 1 second to 24 hours remain available. Plans with joins, unions, ranking, ordering, nested aggregates, collections or DISTINCT aggregates are refused in streaming. A refused SQL keeps the current query running. Snapshot mode keeps batch queries, including distinct counts and ordering.

The key budget is not an exact measure of Flink memory. It complements the event, data read and duration limits; it does not replace resource isolation in production.

## Counts, time and result

For a snapshot, the summary shows the input count, the run time returned by the engine and the number of rows shown. In streaming, **In query** counts events admitted after the filter and budgets; **Active time** is the time since the current SQL version started, including startup and replay, and it freezes when the session stops. **Rows shown** is the size of the visible output. Active time is not per-event latency, and admission does not confirm that every window has closed.
