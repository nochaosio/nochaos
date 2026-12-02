---
title: Logs and log patterns
description: Search logs with LogsQL in your own VictoriaLogs, and see them grouped into templates with new and surging patterns and what each one costs.
order: 7
---

## Log explorer

**Logs › Log explorer** searches the logs of the selected environment with
[LogsQL](https://docs.victoriametrics.com/victorialogs/logsql/), the query
language of VictoriaLogs, in your account's own Grafana:

![Logs › Log explorer: LogsQL in your account's own Grafana.](/screens/logs.webp)

```text
service.name:="checkout" AND error
```

```text
service.name:="checkout" AND severity_text:=ERROR | stats by (http.route) count()
```

Resource and log attributes are fields: filter on them with `field:=value`,
on the message with plain words or phrases, and aggregate with pipes
(`| stats`, `| sort`, `| limit`).

Logs written inside a span carry `trace_id` and `span_id`, so you can go from
a log line to the trace it belongs to, and from a trace or a service to its
log lines: see [Logs, traces and metrics together](/apm/correlation/).

## Log patterns

**Logs › Log patterns** groups log lines into **templates** per service, as
they arrive. `user 8812 logged in from 10.0.0.4` and `user 17 logged in from
10.2.9.1` become one template, `user <*> logged in from <*>`.

![Logs › Log patterns: templates per service, new and surging ones, and their volume.](/screens/log-patterns.webp)

For each template you see:

- how many lines it produced and how many bytes, so you know which ones drive
  your log volume and your bill;
- whether it is **new** (first seen recently) or **surging** (growing much
  faster than the rest of its service's logs);
- sample lines.

New and surging templates are often the first sign of an incident: an error
message nobody had seen before, or a warning that suddenly makes up half the
volume.

Personal data (emails, document numbers, card numbers and the like) is masked
before a line is turned into a template, so templates never hold it.

## Retention

Logs are kept for the [retention](/account/retention/) of your installation.
