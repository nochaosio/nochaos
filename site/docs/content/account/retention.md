---
title: Retention
description: How long each kind of data is kept, and where the installation sets it.
order: 6
---

Each store keeps data for the time its installation sets. The defaults of the
[Helm charts](https://github.com/nochaosio/nochaos/tree/main/deploy/helm):

| Data | Store | Default | Chart value |
|---|---|---|---|
| Metrics | VictoriaMetrics | 30 days | `metrics.retention` |
| Logs | VictoriaLogs | 7 days | `logs.retention` |
| Traces | VictoriaTraces | 7 days | `traces.retention` |
| Events | ClickHouse | 7 days | `events.retentionDays` |

Change them in your values and run `helm upgrade`; older data is deleted by the
store on its next pass. Disk is the only limit: give the stores the volume the
retention needs at your volume.
