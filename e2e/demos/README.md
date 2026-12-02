# demos: community demo apps against nochaos

Four open-source demo systems, each a different architecture, run locally and
send everything they emit to one real nochaos account. Unlike the suites,
nothing here knows the expected totals: the point is realistic, messy traffic
(auto-instrumentation, scrapers with their own defaults, Loki pushes, Kafka,
Kubernetes) and whatever breaks on the way.

| Demo | Architecture | How it sends | Environment |
|---|---|---|---|
| [OpenTelemetry Demo](https://github.com/open-telemetry/opentelemetry-demo) | ~20 polyglot microservices (Go, Java, .NET, Node, Python, Rust, PHP...), gRPC + HTTP, Kafka, Valkey, PostgreSQL, Envoy, flagd | its own collector, `otlp_http` exporter added through `otelcol-config-extras.yml` | `production` |
| [Online Boutique](https://github.com/GoogleCloudPlatform/microservices-demo) | 11 gRPC microservices on **Kubernetes** (kind) | the **Get started > Kubernetes** Helm values (node + cluster collectors), plus app traces and pod logs | `boutique` |
| [intro-to-mltp](https://github.com/grafana/intro-to-mltp) (Mythical Beasts) | **event-driven**: Node.js requester → API server → PostgreSQL, requests also queued on RabbitMQ for a recorder | one collector: OTLP gRPC traces, **Loki push** logs, **Prometheus** scrape | `mltp` |
| [Spring PetClinic Microservices](https://github.com/spring-petclinic/spring-petclinic-microservices) | **Java / Spring Cloud**: config server, Eureka discovery, API gateway, three services | **no collector**: the OpenTelemetry Java agent in every JVM with the Get started SDK variables (`http/protobuf`) | `petclinic` |

Each demo also runs a load generator (Locust, the Boutique loadgenerator, k6).

## Run

```
# 1. environments production/boutique/mltp/petclinic in your organization, one key each
#    (signs in with OOP_LOGIN/OOP_PASSWORD) -> results/demos/account.json
node demos/account.mjs
key() { node -e "console.log(require('./results/demos/account.json').keys['$1'])"; }

# 2a. OpenTelemetry Demo (full: Kafka, accounting, fraud-detection), frontend on :18080
git clone --depth 1 https://github.com/open-telemetry/opentelemetry-demo ../otel-demo
cp demos/otel-demo/otelcol-config-extras.yml ../otel-demo/src/otel-collector/
(cd ../otel-demo && NOCHAOS_TOKEN=$(key production) docker compose \
  -f compose.yaml -f compose.full.yaml -f "$OLDPWD/demos/otel-demo/compose.oma.yaml" up -d --no-build)

# 2b. Online Boutique on kind, collectors from Get started
mkdir -p results/demos/k8s && node demos/snippet.mjs results/demos/k8s online-boutique
kind create cluster --name online-boutique
bash results/demos/k8s/secret.sh
helm repo add open-telemetry https://open-telemetry.github.io/opentelemetry-helm-charts
helm install nochaos-node open-telemetry/opentelemetry-collector -f results/demos/k8s/node.yaml -f demos/boutique/apps.yaml
helm install nochaos-cluster open-telemetry/opentelemetry-collector -f results/demos/k8s/cluster.yaml
kubectl apply -k demos/boutique

# 2c. intro-to-mltp
git clone --depth 1 https://github.com/grafana/intro-to-mltp ../intro-to-mltp
NOCHAOS_TOKEN=$(key mltp) MLTP_SRC=$PWD/../intro-to-mltp docker compose -f demos/mltp/compose.yml up -d

# 2d. PetClinic with the Java agent, gateway on :18081
mkdir -p demos/petclinic/agent && curl -sSLo demos/petclinic/agent/opentelemetry-javaagent.jar \
  https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/latest/download/opentelemetry-javaagent.jar
NOCHAOS_TOKEN=$(key petclinic) docker compose -f demos/petclinic/compose.yml up -d

# 3. check each one (API + screenshots in results/demos/<label>/)
node demos/check.mjs otel-demo env=production svc=frontend host=1
node demos/check.mjs boutique  env=boutique  svc=frontend k8s=online-boutique
node demos/check.mjs mltp      env=mltp      svc=mythical-server
node demos/check.mjs petclinic env=petclinic  svc=api-gateway
```

More load: Locust in the OpenTelemetry Demo starts with 5 users; the run below
used 50 (`POST /swarm` on the load-generator, port 8089, `user_count=50`).

Stop: `docker compose ... down` for the compose demos, `kind delete cluster --name online-boutique`.

## Sent vs consolidated: the ledger

`demos/ledger.mjs` checks that production kept everything a demo sent. It
reads the demo collector's own counters (`otelcol_exporter_sent_*` and
`send_failed_*` of the `otlp_http/nochaos` exporter, published by the
overlay on `127.0.0.1:18888`, never through the platform) and the account's
`/api/usage` month items. Use an account that receives nothing else, created
just before the collector starts, so absolute totals compare directly.

```
echo '{"username":"...","password":"..."}' > acc.json            # the account
NOCHAOS_TOKEN=$(node demos/ledger.mjs key acc.json) docker compose ... up -d
node demos/ledger.mjs snap acc.json snap-a.json                    # any time
# stop everything but the collector, wait ~4 min for the metering, then
node demos/ledger.mjs snap acc.json snap-b.json
node demos/ledger.mjs diff snap-a.json snap-b.json                 # a window
```

Run of 2026-11-16 (OpenTelemetry Demo, 30 Locust users, 37 min): spans
514,453 sent = 514,453 metered, metric points 242,187 = 242,187, logs equal
but for the few in flight (the collector keeps logging about itself), 0 send
failures.

## What the demos needed (client side)

- **Collect metrics every 60 s.** nochaos keeps one point per series per
  minute and admits as many points per minute as the plan has series. The
  OpenTelemetry Demo scrapes docker_stats, hostmetrics, nginx, redis,
  postgresql and kafkametrics every 10 s, and kubeletstats / k8s_cluster
  default to 10-20 s: with four demos on one Pro account (15,000 points per
  minute) that was 13,837 `429 metric_frequency` in ~30 min and dropped
  batches. `otel-demo/otelcol-config-extras.yml`, `mltp/otel.yml` and the
  Get started values now use 60 s; no 429 afterwards.
- **Batch in the exporter** (OpenTelemetry Demo). Its pipelines have no
  `batch` processor, so every SDK flush became one request: "sending queue is
  full" (335 dropped trace batches in 10 min) once the exporter had no
  `sending_queue.batch`. Batching by bytes (0.5-3 MB, under the 4 MiB request
  limit) fixed it: 0 failures.
- **Loki push logs** (intro-to-mltp) carry `service_name` and `level` as stream
  labels; the `loki` receiver puts them on each record, so without
  `transform/logs` every log is `unknown_service`.
- The Boutique's cart (.NET), ad (Java) and shipping (Go) services have no
  tracing upstream: they show as `10.96.x.x` External nodes on the service map.
- PetClinic: `MANAGEMENT_TRACING_ENABLED=false`, or Spring's own Zipkin
  reporter keeps failing next to the agent.

## Run of 2026-10-29 (account otel-demo-1029, Pro, then Team)

All checks passed once the fixes below were deployed; in the last 10 minutes
of the run no exporter dropped anything:

| Demo | RED services | Traces | Logs | Infra |
|---|---|---|---|---|
| OpenTelemetry Demo | 17 (frontend, checkout, payment, cart, kafka consumers...) | up to 33 spans, all crossing services | 100 patterns | host `universe` |
| Online Boutique | 7 (the traced ones) | up to 39 spans | 66-79 patterns, every service | 1 node ready, 24-25 pods |
| intro-to-mltp | 3 (requester, server, recorder) | up to 37 spans across the queue | 25 patterns | - |
| PetClinic | 6 (gateway, customers, visits, vets, config, discovery) | up to 17 spans | 100 patterns, every service | - |

The account received ~1.9 M items in the first 40 minutes (OpenTelemetry Demo
at 50 Locust users, ~10 req/s).

### Platform bugs found and fixed

| Symptom | Cause | Fix |
|---|---|---|
| Metrics batches over ~1 MB answered **500** `MESSAGE_TOO_LARGE`, whole batch dropped (~4000 points/min) | the gateway's kafka exporter kept franz-go's 1,000,000-byte default; the topics allow 8 MiB | platform `362c5fa` (`max_message_bytes: 8388608`), issue #12 |
| The fix above reached the ConfigMap but not the pods (gateways 5h44m old after the sync) | collector and Vector configs in fixed-name ConfigMaps: neither reloads a mounted file, nothing rolled the pods | platform `6808071` + `5f63ea4`: kustomize `configMapGenerator` (hashed names) for the 8 ingest/consume configs |
| Get started hosts/Kubernetes snippets spent the metrics allowance up to 6x faster than storage keeps it | 30 s / receiver defaults | platform `15a0568`, docs `952a10e`: 60 s, and the docs explain the `metric_frequency` 429 |
| Infrastructure > Kubernetes listed pods deleted by a rollout first, as **Unknown** with no node | restarts (`increase` over the range) created pod rows; phase/CPU/memory look at the last 5 min | platform `5b21b44` |
| Usage said metrics were "Receiving" with Active 15.0k of 15.0k while 770,200 samples of new series had been dropped in the hour: new pods (the Boutique's own collectors) never appeared | `/api/usage` returns `series_dropped`, the page ignored it | platform `562aa4d` + `c54d54e`: meter of active series and a "Series limit reached" badge with the count |

Not bugs, worth knowing:

- Pro allows 15,000 active series; the four demos together passed it within
  the first hour (29,000 active once on Team, 45,000). The account was moved
  to Team mid-run.
- intro-to-mltp is the only demo exporting over **gRPC**; it had three bursts
  of 10 `DeadlineExceeded` at once (all streams share one HTTP/2 connection
  through Cloudflare), all retried, none dropped. The HTTP exporters had none.
- The latest `opentelemetry-collector` chart rewrites `otlphttp` to
  `otlp_http` with a deprecation warning ("auto-rewrite will be removed in a
  future release"); the snippets still use the classic names on purpose
  (valid on 0.139 and newer).
