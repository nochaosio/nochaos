---
title: Traces
description: Search distributed traces by service, operation, status and duration, and read each one as a waterfall.
order: 2
---

## Search

**APM › Traces** searches the traces of the selected environment and time
range. Filter by:

![APM › Traces: duration over time and the matching traces.](/screens/traces.webp)

- service (required) and operation;
- status: all traces or errors only;
- minimum duration, such as `300ms` or `2s`.

The filters live in the URL, so a search can be shared as a link.

Results show the root operation, the services involved, the span count and
the duration. Click one to open it.

## A trace

The trace view is a waterfall: every span on a time axis, nested under its
parent, colored by service. Select a span to see its attributes, resource
attributes, events (including exceptions with their stack) and links.

![A trace as a waterfall, colored by service.](/screens/trace.webp)

The **Logs** and **Metrics** tabs of a trace show its log lines and the
metrics of its services at that moment: see
[Logs, traces and metrics together](/apm/correlation/).

Spans with status `ERROR` are marked in red, so in a long trace you find the
failing call quickly.

## Jaeger UI

Every account also has its own **Jaeger UI**, reachable from the trace view
and from the portal's `/jaeger/` path with your portal session. Use it for
Jaeger's trace comparison and its own search syntax.

## Missing spans or broken traces?

Traces are stitched together by the trace context propagated between services
(`traceparent`). If a trace stops at a service boundary:

- check both services use the `tracecontext` propagator (the default of every
  OpenTelemetry SDK);
- check proxies in between forward the `traceparent` header;
- with Python behind uvicorn, install `uvicorn[standard]` (see
  [Troubleshooting](/reference/troubleshooting/#traces-from-different-requests-are-merged)).

Traces are kept for the [retention](/account/retention/) of your installation.
