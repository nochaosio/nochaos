# Profiles

A profile is a set of services and one collector configuration. All three
read the same files in [deploy/config](../deploy/config), so a dashboard or an
alert rule behaves the same in every profile.

| | basic | intermediate | professional |
|---|---|---|---|
| Collector configuration | [basic.yaml](../deploy/config/collector/basic.yaml) | [intermediate.yaml](../deploy/config/collector/intermediate.yaml) | [professional.yaml](../deploy/config/collector/professional.yaml) and [professional-consumer.yaml](../deploy/config/collector/professional-consumer.yaml) |
| Services | collector, VictoriaMetrics, VictoriaLogs, VictoriaTraces, Grafana | basic plus vmalert and Alertmanager | intermediate plus Kafka and a consumer collector tier |
| Ingestion authentication | none | API keys | API keys |
| Docker Compose | yes | yes | yes, single broker |
| Kubernetes | yes | yes | yes, 3 brokers, autoscaled gateways |

## basic

For a team starting out, a side project or a single server.

- One collector receives OTLP and writes straight to the three stores.
- The [privacy processor](../processor/privacyprocessor) masks bearer tokens
  and card numbers.
- Grafana comes with datasources and dashboards for logs, ingestion and the
  pipeline itself.
- No authentication: keep ports 4317 and 4318 on a trusted network. The
  Compose file binds them to 127.0.0.1 unless you change `OMA_BIND`.

Measured on Docker Compose right after start with light traffic: about
700 MiB of memory for the whole stack. Plan 1 GiB, and 20 GB of disk per store
to start.

## intermediate

For production services of a small company, still on one host.

Everything in basic, and:

- **API keys.** Every request needs `Authorization: Bearer <key>`. Each key
  carries attributes, and `environment` becomes
  `deployment.environment.name` on everything the key sends. A client cannot
  write to another environment by setting the attribute itself.
- **APM.** The `spanmetrics` connector turns spans into request rate, error
  rate and latency per service and operation; `servicegraph` derives who calls
  whom. The APM dashboard and the latency and error alerts use them.
- **AI cost.** The [genaicost processor](../processor/genaicostprocessor)
  prices LLM calls and the `sum` connector turns the price into the metric
  `gen_ai_client_cost_total`, charted per model and service.
- **HTTP checks.** The `http_check` receiver probes URLs every 30 seconds.
- **Alerts.** vmalert evaluates the rules in
  [deploy/config/vmalert](../deploy/config/vmalert) and Alertmanager routes
  them (configure a receiver in
  [alertmanager.yaml](../deploy/config/alertmanager/alertmanager.yaml)).

About 750 MiB measured right after start; plan 2 GiB so the stores have room
for caches as data grows.

## professional

For teams that cannot lose telemetry during incidents or upgrades, and need
to scale ingestion independently from storage.

Everything in intermediate, and the collector is split in two tiers with Kafka
between them:

```mermaid
flowchart LR
  apps[Services] -->|OTLP + API key| gw[gateway collectors<br/>auth, environment, privacy]
  gw --> k[(Kafka<br/>otlp_spans, otlp_metrics, otlp_logs)]
  k --> c[consumer collectors<br/>APM, AI cost]
  c --> stores[(Victoria stores)]
```

- Once the gateway answers 2xx, the data is in Kafka. A store that is down or
  slow only delays data; consumers catch up when it returns.
- Sensitive data is masked at the gateway, before it is written to Kafka.
- Gateways and consumers scale separately. On Kubernetes the gateway has a
  HorizontalPodAutoscaler (2 to 6 replicas), both tiers have
  PodDisruptionBudgets, and Kafka runs three brokers with replication factor 3
  and `min.insync.replicas=2`, so one broker can be lost.
- The Pipeline health dashboard shows consumer lag, and an alert fires when
  consumers fall behind.

On Kubernetes, plan three nodes with 4 GiB each. The autoscaler needs
metrics-server in the cluster; without it the gateway stays at two replicas. On Docker Compose the profile
runs with a single broker, which is useful to test the topology but gives no
broker redundancy.

## Choosing

- Start with **basic** if you only want to look at your data.
- Move to **intermediate** as soon as telemetry crosses a network you do not
  control, or you want alerts. This is the right profile for most small
  companies.
- Move to **professional** when you run on Kubernetes and losing minutes of
  telemetry during a store upgrade or an incident is not acceptable.

## Moving between profiles

Profiles are additive and use the same volumes, so data is kept.

Docker Compose: change `COMPOSE_PROFILES` in `deploy/compose/.env` and run
`make up PROFILE=<profile>`. When going down a profile, stop the services the
new profile does not use, for example
`docker compose stop kafka collector-consumer` in `deploy/compose`.

Kubernetes: `kubectl apply -k deploy/kubernetes/overlays/<profile>`. Going down
a profile leaves the extra workloads running; delete them by name or use
`kubectl apply --prune` with a label selector.
