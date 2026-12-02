---
title: Kubernetes
description: Instrument workloads with the OpenTelemetry Operator and monitor nodes, pods and workloads with two Collector releases from the official Helm chart.
order: 4
---

There are two separate things to set up on a cluster, and you can do either
one alone:

1. **Your applications**: traces, metrics and logs from the code, injected by
   the OpenTelemetry Operator.
2. **The cluster itself**: CPU, memory, pods and workloads, collected by the
   OpenTelemetry Collector and shown in
   [Infrastructure › Kubernetes](/infrastructure/hosts-and-kubernetes/#kubernetes).

## Applications: the OpenTelemetry Operator

With the [OpenTelemetry Operator](https://opentelemetry.io/docs/kubernetes/operator/)
installed, one `Instrumentation` resource holds the exporter settings and an
annotation on each workload injects the right auto-instrumentation agent.

Store the key:

```bash
kubectl create secret generic nochaos \
  --from-literal=OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer%20<YOUR_API_KEY>"
```

Create the `Instrumentation`:

```yaml
apiVersion: opentelemetry.io/v1alpha1
kind: Instrumentation
metadata: { name: nochaos }
spec:
  exporter: { endpoint: https://ingest.nochaos.example.com }
  env:
    - name: OTEL_EXPORTER_OTLP_HEADERS
      valueFrom: { secretKeyRef: { name: nochaos, key: OTEL_EXPORTER_OTLP_HEADERS } }
  propagators: [tracecontext, baggage]
  sampler: { type: parentbased_always_on }   # every trace; the operator warns when it is left unset
```

Annotate the pod template of each workload with its language:

```yaml
spec:
  template:
    metadata:
      annotations:
        instrumentation.opentelemetry.io/inject-java: "nochaos"
        # or inject-nodejs, inject-python, inject-dotnet, inject-go
```

The operator names each service after its workload. Set `OTEL_SERVICE_NAME`
in the container if you prefer another name.

> [!NOTE]
> Some injected agents default to OTLP/gRPC. If a language's agent ignores the
> endpoint scheme, add `OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf` to the
> `env` of the `Instrumentation`.

## The cluster: two Collector releases

Cluster monitoring uses the official
[opentelemetry-collector Helm chart](https://github.com/open-telemetry/opentelemetry-helm-charts)
twice: a DaemonSet for what each node knows, and a single replica for the state
of the cluster.

```bash
helm repo add open-telemetry https://open-telemetry.github.io/opentelemetry-helm-charts
kubectl create secret generic nochaos --from-literal=token=<YOUR_API_KEY>
```

### node.yaml: one agent per node

```yaml
mode: daemonset
image: { repository: otel/opentelemetry-collector-contrib }
# every node, tainted pools included (a node without the agent shows no CPU or memory)
tolerations: [{ operator: Exists }]
presets:
  kubeletMetrics: { enabled: true }
  hostMetrics: { enabled: true }
extraEnvs: [{ name: NOCHAOS_TOKEN, valueFrom: { secretKeyRef: { name: nochaos, key: token } } }]
config:
  receivers:
    # kubelet serving certificates are often self-signed (no IP SAN): without this, nodes show no CPU or memory
    kubeletstats: { insecure_skip_verify: true, collection_interval: 60s }
    # one point per minute is enough for these views: scraping faster only adds series samples
    hostmetrics: { collection_interval: 60s, scrapers: { load: {} } }   # load: so cluster.yaml (no host preset) still validates
    k8s_cluster: { collection_interval: 60s }   # used by cluster.yaml
  processors:
    resource/cluster: { attributes: [{ key: k8s.cluster.name, value: my-cluster, action: upsert }] }
  exporters:
    otlphttp/nochaos:
      endpoint: https://ingest.nochaos.example.com
      headers: { Authorization: "Bearer ${env:NOCHAOS_TOKEN}" }
  service:
    pipelines:
      metrics: { processors: [resource/cluster, batch], exporters: [otlphttp/nochaos] }
```

```bash
helm install nochaos-node open-telemetry/opentelemetry-collector -f node.yaml
```

### cluster.yaml: cluster state

Same file as `node.yaml`, with these keys changed:

```yaml
mode: deployment
replicaCount: 1
presets:
  clusterMetrics: { enabled: true }
```

```bash
helm install nochaos-cluster open-telemetry/opentelemetry-collector -f cluster.yaml
```

Keep `replicaCount: 1`: the cluster receiver reports the state of the whole
cluster, and two replicas would report it twice.

### Name your cluster

`k8s.cluster.name` is what the Kubernetes screen groups by. Use the same value
in both files, and a different one per cluster.

## Both at once

Already running a Collector DaemonSet for your applications? Add the
`kubeletstats` and `hostmetrics` receivers to it instead of installing a second
one; what matters is the exporter and the `k8s.cluster.name` attribute.
