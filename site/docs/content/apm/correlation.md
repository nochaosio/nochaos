---
title: Logs, traces and metrics together
description: Go from a trace to its log lines and to the metrics of that moment, from a chart to the traces behind a spike, and from a log line to its trace.
order: 2.5
---

The portal links the three signals by what your application already shares:
the **trace id** on each log line, and the **service, endpoint and moment** on
the metrics.

| From | To | Where |
| --- | --- | --- |
| A trace | its log lines | trace view, **Logs** tab |
| A span | the log lines written inside it | trace view, select a span, **N log lines from this span** |
| A log line | its span | trace view, **Logs** tab, click the span of the line |
| A trace | the metrics of every service at that moment | trace view, **Metrics** tab |
| A chart point | the traces of that moment | service page, click the **Requests**, **Errors** or **Latency** chart |
| A service | its log lines, each linked to its trace | service page, **Logs** tab |
| The Log explorer (Grafana) | the trace in the portal | the `trace_id` field of a log line, **Open in nochaos** |

## From a trace to its logs

The **Logs** tab of a trace lists every log line that carries the trace's id,
oldest first, with the span that wrote it. Click the span to see it in the
waterfall. In the waterfall, a span with log lines shows a button with their
count.

Lines are matched by the trace id in any of these fields, in lower or upper
case: the OpenTelemetry log record's own trace id, or a `trace_id`, `traceId`,
`traceID` or `trace.id` attribute. The span is found the same way (`span_id`,
`spanId`, `span.id`). Lines are searched from 2 minutes before the trace starts
to 2 minutes after it ends; at most 500 are shown.

## From a trace to the metrics of that moment

The **Metrics** tab shows, for each service of the trace, its requests, error
rate and p95 latency for 30 minutes on each side of the trace, with the trace
marked on the charts. For each endpoint the trace went through, the span's own
duration is compared with that endpoint's p50, p95 and p99 at that time:

- `<p50`: faster than half of the requests;
- `p50-p95`: an ordinary request;
- `p95-p99`: slower than 95% of the requests;
- `>p99`: slower than 99% of them, an outlier.

So you can tell at a glance whether the trace you opened is the slow one or the
whole service was slow at that moment. **Traces around this moment** opens the
service's other traces of those minutes.

Endpoints are the server and consumer spans, as on the service page.

## From a chart to the traces behind it

On a service page, click a point of a chart to open its **Traces** tab with
the traces of that moment (one chart step on each side):

- **Requests**: every trace;
- **Errors**: the traces with errors;
- **Latency**: the traces slower than that moment's p95.

The window shows as a tag above the results; remove it to search the whole
time range again.

## From a service's logs to traces

The **Logs** tab of a service lists its newest log lines (at most 200), with
filters for level, text and lines that have a trace. Each line with a trace id
links to its trace.

The tab also tells how many of the service's lines in the range carry a trace
id. Below 90%, some of your logs cannot be linked: see the next section.

## Make your logs carry the trace id

| Language | How |
| --- | --- |
| Java | The OpenTelemetry Java agent fills it for Logback, Log4j and JUL. Without the agent, the `opentelemetry-logback-mdc` or `log4j-context-data` instrumentation writes `trace_id`/`span_id` to the MDC; add them to a JSON layout. |
| Python | `opentelemetry-instrument` with `OTEL_PYTHON_LOGGING_AUTO_INSTRUMENTATION_ENABLED=true` and `OTEL_LOGS_EXPORTER=otlp`. |
| Node.js | `@opentelemetry/instrumentation-pino`, `-winston` or `-bunyan` (included in `auto-instrumentations-node`). |
| .NET | The OpenTelemetry logging provider (`AddOpenTelemetry()` on `ILoggingBuilder`). |
| Go | `otelslog` (the slog bridge), and log with the request's `context.Context`. |
| Ruby, PHP, Rust, C++ | The SDK's logs bridge where it exists, or write the active span's ids as `trace_id` and `span_id` fields of each JSON line. |

Logs collected from files (the Collector's `filelog` receiver) keep the ids if
the line is JSON with one of the fields above and the receiver parses it.

## Limits

- Lines more than 2 minutes away from their trace are not found from the trace
  (the time window keeps the search fast); they still link to the trace from
  the service's **Logs** tab.
- Metrics do not keep trace ids on each point (exemplars): the link from a
  chart to traces is by service, endpoint and time.
- The **Metrics** tab covers at most 8 services of a trace.
