---
title: APM and services
description: Rate, errors, latency percentiles and Apdex for every service and endpoint, computed from your spans with no extra instrumentation.
order: 1
---

APM is computed from the spans you already send. There is nothing else to
install: as soon as traces arrive, every service shows up with its RED metrics
(rate, errors, duration).

## Services

**APM › Services** lists every `service.name` in the selected environment,
from its **server** and **consumer** spans (requests it handled and messages it
consumed), with:

![APM › Services, grouped by service.name and environment.](/screens/services.webp)

| Column | Meaning |
|---|---|
| Throughput | Requests or messages per second. |
| Error rate | Share of server and consumer spans with status `ERROR`. |
| p50 / p95 / p99 | Latency percentiles of those spans. |
| Apdex | User satisfaction from 0 to 1, with a threshold of 500 ms: a request at or under 500 ms is satisfied, up to 2 s is tolerating, above that is frustrated. |

Client spans (calls your service makes) do not count towards its own RED: they
show up on the [service map](/apm/service-map/) as the edges to whatever
it called.

## A service

Open a service to see its RED over time and the same table per **operation**
(endpoint, RPC method or message handler, from the span name). Span names
should be route templates (`GET /orders/{id}`), which every OpenTelemetry
instrumentation already does; a span name with ids in it would make one
operation per id.

![A service: RED over time, its operations and the callers and callees around it.](/screens/service.webp)

From a service you can jump to its traces and errors.

## Errors

**APM › Errors** groups error spans by service, exception type and message.
Ids, numbers and other variable parts of the message are normalized, so
`order 81723 not found` and `order 99 not found` are one group. Each group shows
when it started, how often it happens and sample traces.

![APM › Errors: error groups with trends and counts.](/screens/errors.webp)

An error is a span with status `ERROR`. Exceptions recorded on the span
(`exception.type`, `exception.message`, `exception.stacktrace`) give the group
its type, message and stack.

## Overview

The **Overview** page puts the account on one screen: RED of the busiest
services, recent errors, firing alerts, ingestion of the last hours and a
level-one map of what calls what.

## Get better results

- Set `service.version` on every service: [Deployments](/apm/deployments/)
  depends on it.
- Keep `service.name` stable across deploys and replicas; put the instance in
  `service.instance.id`.
- Record exceptions on spans (most instrumentations do it for unhandled ones)
  so errors have a type and a stack.
