---
title: "Infrastructure"
description: "Hosts and Kubernetes views over OTLP metrics from the customer's OpenTelemetry Collector."
order: 7
---

The user sees hosts (CPU, memory, disk, load, network) and Kubernetes clusters (nodes, pods, workloads). The data is ordinary OTLP metrics sent by the customer's own OpenTelemetry Collector. The platform has no agent of its own.

## At a glance

| | |
|---|---|
| Module id and flag | `infrastructure`, `module.infrastructure`, on by default |
| Menu | Infrastructure: Hosts (`/infrastructure/hosts`), Kubernetes (`/infrastructure/kubernetes`) |
| Portal | `apps/portal/src/pages/Infrastructure.jsx` (Hosts, HostDetail, Kubernetes), `apps/portal/src/lib/infra.js`. The collector configs are shown by `apps/portal/src/pages/Setup.jsx` (core) |
| API | 3 routes under `/api/infra/`: `hosts`, `hosts/{host}`, `kubernetes` |
| Backend code | `apps/services/internal/api/telemetry_infra.go`; routes in `apps/services/internal/api/telemetry_routes.go` |
| Processes | `apps/services/cmd/api` (handlers), `apps/services/cmd/tenant-router` (writes metrics to the tenant store), `apps/services/cmd/mcp` (tools `list_hosts`, `get_host`, `get_kubernetes`) |
| Background jobs | none |
| Stream jobs (Flink) | none |
| Storage | No PostgreSQL table. Metrics in the tenant VictoriaMetrics |
| Open-source tools | VictoriaMetrics, OpenTelemetry Collector (receivers `hostmetrics`, `kubeletstats`, `k8s_cluster` on the customer side), Kafka |
| Needs modules | none |
| Tests | 1 Go test file, 1 portal test file; e2e suite `e2e/suites/infra`, real agents in `e2e/suites/onboarding/linux-hosts` and `e2e/suites/onboarding/kubernetes-cluster` |

## Write path

```mermaid
flowchart LR
  col["Customer collector: hostmetrics, kubeletstats, k8s_cluster"] --> gw["Pipeline collector"]
  gw --> router["tenant-router"]
  router --> vm["VictoriaMetrics (tenant)"]
```

- The customer runs an OpenTelemetry Collector with `hostmetrics` (hosts) or `kubeletstats` and `k8s_cluster` (Kubernetes) and exports OTLP with an account key. The setup page gives the config (`apps/portal/src/pages/Setup.jsx`).
- `tenant-router` writes to the tenant's VictoriaMetrics, which runs with `-opentelemetry.usePrometheusNaming` (`infra/charts/tenant-stack/templates/storage.yaml`). That is why `system.cpu.utilization` is queried as `system_cpu_utilization_ratio`.
- One collector forwards them straight to `tenant-router` (`dev/config/pipeline.yaml`); with `STREAM=1` it also produces them to the Kafka topic `otlp.metrics`.
- These metrics count in the same metrics quota as any other (D28 in `docs/decisions.md`).

## Read path

```mermaid
flowchart LR
  page["Infrastructure.jsx"] --> apijs["apps/portal/src/api.js"]
  apijs --> gate["API: session, module gate"]
  gate --> h["telemetry_infra.go"]
  h --> run["runAll (telemetry_red.go)"]
  run --> vm["VictoriaMetrics (tenant)"]
```

- The pages poll every 30 s: `GET /api/infra/hosts`, `/api/infra/hosts/{host}`, `/api/infra/kubernetes`, each with `range` and `env`; Kubernetes also takes `cluster`.
- `telemetry_infra.go` builds a fixed set of MetricsQL queries and runs them in parallel with `runAll` from `telemetry_red.go`.
- Pure functions merge the results into rows: `mergeHosts` (one row per `host_name`) and `mergeKubernetes` (clusters, nodes, pods, workloads).
- Host and cluster names from the URL must match a strict pattern before they go into a query (`infraName`).

## Data

- Nothing is stored by this module. It reads series in the tenant's VictoriaMetrics; retention is the plan's metric retention.
- Host series: `system_cpu_utilization_ratio`, `system_memory_utilization_ratio`, `system_memory_usage_bytes`, `system_filesystem_utilization_ratio`, `system_filesystem_usage_bytes`, `system_cpu_load_average_1m`, `system_cpu_logical_count`, `system_network_io_bytes_total`, `system_disk_io_bytes_total`. Key labels: `host_name`, `os_type`, `deployment_environment_name`.
- Kubernetes series: `k8s_node_condition_ready` (also with the `_ratio` suffix), `k8s_node_cpu_usage`, `k8s_node_memory_working_set_bytes`, `k8s_node_memory_available_bytes`, `k8s_pod_phase`, `k8s_pod_cpu_usage`, `k8s_pod_memory_working_set_bytes`, `k8s_container_restarts`, and desired and ready counts of deployments, statefulsets and daemonsets. Key labels: `k8s_cluster_name`, `k8s_namespace_name`, `k8s_node_name`, `k8s_pod_name`.
- Current values use `last_over_time(...[5m])`. A host is `up` when its last sample is younger than 180 s. Hosts that stopped reporting sort first.

## When something is down

- VictoriaMetrics fails or one query fails: the route answers 502 with "metrics backend: ...". There is no cache and no partial answer.
- A range longer than the plan's metric retention: 400 (`parseRange`).
- An invalid host or cluster name: 400.
- A host that stops sending stays in the list for the selected range with `up: false`.
- No stream job is involved, so Flink being down does not affect this module.
- What the page shows when the customer's collector lacks a metric (for example `system.cpu.logical.count`, off by default in `hostmetrics`): the value is 0. Verified for CPU count in the comment in `Setup.jsx`; other metrics not verified.

## Maturity

Score: 4 of 5 for Hosts, 3 of 5 for Kubernetes (docs/maturity.md, 2026-11-23). The catalog entry records 3, the lowest.

What works: host CPU, memory, disk and load matched exactly what the testers sent. Kubernetes shows nodes, pods and workloads.
What is left:
- Kubernetes: no drill-down into a pod.
- Seen in code: no cache; every poll of the Kubernetes page runs 15 queries and the host list 9.
- Seen in code: no pagination or limit on hosts, pods or workloads in the response.
- Seen in code: the Kubernetes view needs the `k8s.cluster.name` resource attribute; series without it are not selected (`k8s_cluster_name!=""`).

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: the handlers are methods of `api.Server` in `apps/services/internal/api` and call helpers that live in the APM file `telemetry_red.go` (`parseRange`, `runAll`, `withEnv`, `stepFor`, `promLabel`). It owns no table and no stream job, so storage is not a blocker.

## Decisions worth knowing

- No proprietary agent: hosts and Kubernetes come from the customer's OpenTelemetry Collector (D28 in `docs/decisions.md`).
- Total memory is computed as used divided by utilization, because the hostmetrics memory states do not add up to the total (comment in `apps/services/internal/api/telemetry_infra.go`).
- Node readiness is matched under two names, with and without `_ratio`, to support older collectors (`nodeReady` in `telemetry_infra.go`).
- The cluster picker lists every cluster, whichever one is selected (`infraKubernetes` in `telemetry_infra.go`).
