---
title: Infrastructure
description: Hosts and Kubernetes clusters reporting through the OpenTelemetry Collector, with CPU, memory, disks, network, nodes, pods and workloads.
order: 10
---

The Infrastructure screens show what your services run on. They are fed by
the OpenTelemetry Collector; see [Hosts](/send-data/hosts/) and
[Kubernetes](/send-data/kubernetes/) for the setup.

## Hosts

**Infrastructure › Hosts** lists every machine reporting through the
`hostmetrics` receiver, by `host.name`, with its OS, CPU count and memory, and
the current CPU, memory and disk utilization, load, network in and out, and
when it last reported. Open a host for its charts over time and its mount
points.

![Infrastructure › Hosts.](/screens/hosts.webp)

Hosts that stopped reporting are listed first, followed by the busiest, so a
machine that went down does not silently disappear.

## Kubernetes

**Infrastructure › Kubernetes** shows each cluster, by `k8s.cluster.name`:

![Infrastructure › Kubernetes: nodes, pods and workloads.](/screens/kubernetes.webp)

- **nodes** with status, CPU, memory and pod count;
- **pods** with namespace, node, phase, CPU, memory and restarts;
- **workloads** (Deployments, StatefulSets, DaemonSets) with available against
  desired replicas.

Node and pod usage comes from the `kubeletstats` receiver of the node agents;
desired state, phases and restarts come from the single `k8s_cluster` replica.

## Common gaps

| Symptom | Cause |
|---|---|
| A host shows 0 CPUs | `system.cpu.logical.count` is disabled in `hostmetrics` (it is by default). |
| Nodes without CPU or memory | The node agent cannot scrape the kubelet: set `kubeletstats: { insecure_skip_verify: true }`, or the node is tainted and the DaemonSet has no tolerations. |
| Every resource counted twice | Two replicas of the cluster Collector. Keep `replicaCount: 1`. |
| Two clusters merged | Both send the same `k8s.cluster.name`. |
