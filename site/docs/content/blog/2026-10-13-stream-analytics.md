---
title: "Stream analytics: service map, SLOs, deployments and patterns"
description: Six streaming jobs now read your telemetry as it arrives, and power five new screens.
date: 2026-10-13
author: nochaos team
---

Storing telemetry and querying it later answers *what happened*. Some
questions are better answered while the data is still flowing: *is this
release slower?*, *is this a retry storm?*, *is this log line new?*

nochaos now runs Apache Flink jobs over every span, log and metric as it
passes through, in addition to storing them. They feed five new screens.

| Screen | Question it answers |
|---|---|
| [Service map](/apm/service-map/) | Who calls whom, with latency seen by the caller and by the callee. |
| [Deployments](/apm/deployments/) | Did the new `service.version` make any operation worse? |
| [Failure patterns](/apm/failure-patterns/) | Is this a retry storm, a breaker or a cascade? |
| [SLOs](/reliability/slos/) | Are we spending the error budget too fast? |
| [Log patterns](/explore/logs/#log-patterns) and [Schema changes](/account/schema-changes/) | What is new in the logs, and what changed in the attributes? |

## Built for many accounts

The algorithms started as research scenarios run on a single dataset. Running
them for many accounts at once changed them: every key now starts with the
account and the environment, the state each account can hold is bounded (an
overflow is counted, never silently dropped), and every result is written as
an absolute value per minute, so a job restarting from a checkpoint cannot
count anything twice.

## Evidence, not just verdicts

Each screen says what its conclusion rests on. A deployment regression shows
the two versions side by side. A failure pattern is *confirmed* only when the
spans say so explicitly, and *likely* or *suspected* otherwise. An SLO with no
traffic is *No data*, not green.
