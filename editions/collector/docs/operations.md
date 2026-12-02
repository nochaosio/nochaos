# Operations

## Exposing the collector

The collector speaks plain gRPC and HTTP. When clients reach it over the
internet, terminate TLS in front of it:

- Docker Compose: a reverse proxy on the host, such as Caddy:

  ```
  otel.example.com {
    reverse_proxy h2c://127.0.0.1:4317   # gRPC
  }
  otel-http.example.com {
    reverse_proxy 127.0.0.1:4318
  }
  ```

- Kubernetes: an Ingress or Gateway API route to the `collector` Service, with
  `appProtocol: grpc` already set on its gRPC port.

Never expose the basic profile outside a trusted network: it has no
authentication. Grafana should sit behind the same proxy, with a strong admin
password or single sign-on.

## Monitoring the stack

The Pipeline health dashboard and the rules in
[pipeline.yaml](../deploy/config/vmalert/pipeline.yaml) and
[storage.yaml](../deploy/config/vmalert/storage.yaml) watch nochaos
itself:

| Alert | Means | First thing to check |
|---|---|---|
| CollectorExportFailing | A store rejects or is unreachable | Is the store up? Free disk? |
| CollectorRefusingData | The memory limiter refuses data | Collector memory limit, number of replicas |
| CollectorQueueAlmostFull | A store is slower than ingestion | Store CPU and disk latency |
| KafkaConsumerLagging | Consumers fall behind | Add consumer replicas (up to 6, the partition count) |
| StoreDown, *DiskAlmostFull | A store is down or filling up | Retention, volume size |

The collector sends its own metrics to VictoriaMetrics every 30 seconds
(`otelcol_*`). The stores are scraped by VictoriaMetrics.

## Backups

All state lives in volumes: one per store, Grafana's (users, saved
dashboards), Alertmanager's (silences) and, in professional, Kafka's (a buffer,
not worth backing up).

- VictoriaMetrics: `vmbackup` takes consistent snapshots to S3, GCS or a
  directory while it runs.
- VictoriaLogs and VictoriaTraces: stop writes or take a filesystem snapshot
  of the volume (LVM, ZFS, cloud disk snapshot). Data is in per-day
  partitions, so old partitions can be copied while the store runs.
- Grafana: back up the volume, or keep dashboards as JSON in Git.

Telemetry is usually less precious than application data. Many teams back up
only Grafana and accept losing history when a disk dies; decide this
explicitly.

## Upgrades

1. Read the changelog of the target version, **Breaking changes** first.
2. Docker Compose: `git checkout v<version>` and `make up PROFILE=<profile>`.
3. Kubernetes: `kubectl apply -k` the overlay at the new tag.

In professional, collectors roll one pod at a time and Kafka keeps the data of
the old ones until the new ones consume it. In basic and intermediate, clients
retry while the collector restarts; SDK exporters retry for a few seconds, an
agent collector with a sending queue for longer.

## Scaling

| Pressure | Do |
|---|---|
| Ingestion CPU | professional: the gateway HPA handles it; raise `maxReplicas` |
| Consumer lag | More `collector-consumer` replicas, up to the partition count; more partitions beyond that |
| Metrics series | VictoriaMetrics handles millions of series on one node; beyond that, the cluster version |
| Log or trace volume | Disk first; VictoriaLogs and VictoriaTraces also have cluster versions |
| Cost | Lower retention, drop noisy attributes with the privacy processor, sample traces with a `probabilistic_sampler` |

## Troubleshooting

**Nothing shows up in Grafana.** Run the end-to-end check against your
deployment (`make smoke` or `scripts/kind-test.sh`). It tells which signal is
missing. Then check the collector logs for exporter errors.

**Clients get `Unauthenticated` or 401.** The key is not in the keys file, or
the header is malformed. `echo -n "$KEY" | omactl apikey hash` must print a
hash that is in the file. In `OTEL_EXPORTER_OTLP_HEADERS` the space must be
`%20`.

**Every service is in the `demo` environment.** Clients are using the demo
key. Give each one its own key with the right `environment`.

**AI cost is zero.** Check the AI cost dashboard: "calls without a price"
means the model is missing from the price list. No priced calls at all means
the spans lack `gen_ai.request.model` or token counts.

**APM is empty but traces exist.** RED metrics are built from `SERVER` spans;
make sure the instrumentation of your service entry points creates server
spans, and wait one flush interval (30 seconds).
