---
title: Glossary
description: The terms used across the portal and these docs.
order: 4
---

| Term | Meaning |
|---|---|
| Account | Your organization in an installation: its members, environments, keys and data. Also called tenant. |
| Active series | A metric name plus a unique set of labels that received data recently. |
| Apdex | User satisfaction from 0 to 1. Here, with a 500 ms threshold: satisfied up to 500 ms, tolerating up to 2 s. |
| API key | `oop_…`; authenticates ingestion into one environment. Write-only. |
| Burn rate | How fast an SLO's error budget is being spent, relative to the pace that would spend it exactly over the window. |
| Environment | A separate space for data inside an account (`dev`, `production`...). |
| Error budget | The share of events an SLO allows to fail over its window. |
| Heartbeat | A rule that fires when a job stops pinging its URL. |
| Log pattern | A template that groups log lines differing only in variable parts. |
| MCP key | `mcp_…`; read-only key for AI clients using the [MCP server](/ai/mcp/). |
| OTLP | The OpenTelemetry protocol, over HTTP or gRPC. |
| p75 / p95 / p99 | The value under which 75%, 95% or 99% of measurements fall. |
| RED | Rate, errors and duration: the three numbers that describe a request-driven service. |
| Session | One visitor's visit to your site, as recorded by the browser SDK. |
| Signal | A kind of telemetry: traces, metrics, logs, events, sessions. |
| Span | One operation within a trace, with a start, a duration, a status and attributes. |
| Trace | The tree of spans of one request across services. |
