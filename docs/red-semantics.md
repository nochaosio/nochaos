# How New Relic, Dynatrace and Datadog compute APM telemetry numbers

Sources checked in October 2026. Purpose: a correctness reference for an OSS platform built on the OpenTelemetry Collector (spanmetrics / servicegraph connectors) with VictoriaMetrics, VictoriaLogs and VictoriaTraces. The top priority is never showing a wrong number.

**Confidence labels.** **[doc]** means an official vendor doc or spec page says it, with the URL cited. **[forum]** means a vendor community post, blog or third-party source, which is weaker. **[unverified]** means no official statement was found, so the claim is a best-knowledge assumption that needs a test before you rely on it. Where vendors left a gap, the platform should state its own rule explicitly instead of guessing.

Reference spec, used throughout: OpenTelemetry HTTP span semantic conventions, https://opentelemetry.io/docs/specs/semconv/http/http-spans/. On SERVER spans, 5xx means span status ERROR and 4xx leaves the status UNSET. On CLIENT spans, both 4xx and 5xx mean ERROR.

---

## 1. Throughput: what counts as a request, and how rates are computed

| | Datadog | New Relic | Dynatrace |
|---|---|---|---|
| Unit of "request" | **Service-entry spans** (Datadog's older term is "top-level"), plus "measured" spans for some integrations. For OTel, with `compute_top_level_by_span_kind`: root, SERVER and CONSUMER spans are entry spans. CLIENT and PRODUCER spans are measured spans (they get stats but are not service requests). INTERNAL spans get no metrics. **[doc]** | Entry spans: `span.kind = server OR consumer` ("root entry spans into a service"). Preferred source is the OTel metrics `http.server.request.duration` / `rpc.server.duration`, not spans. **[doc]** | OneAgent ingests only SERVER and CONSUMER OTel spans as entry points by default. Entry-point rules can change this. Requests are the "request root spans" of a service. **[doc]** |
| Rate unit | `trace.<op>.hits` is a COUNT metric, so the rate is derived at query time (`as_rate()`, per second). **[doc]** | Requests per minute: `rate(count(...), 1 minute)`, with a per-second variant. **[doc]** | Request count per time slot (`builtin:service.requestCount.total`, `dt.service.request.count`). **[forum / unverified for exact naming]** |

Sources:
- DD trace metrics: https://docs.datadoghq.com/tracing/metrics/metrics_namespace/
- DD OTel service-entry mapping: https://docs.datadoghq.com/opentelemetry/mapping/service_entry_spans/
- NR OTel APM data: https://docs.newrelic.com/docs/more-integrations/open-source-telemetry-integrations/opentelemetry/opentelemetry-view-your-data/
- NR RPM in NRQL: https://docs.newrelic.com/docs/apis/rest-api-v2/migrate-to-nrql/
- Dynatrace OneAgent + OTel: https://docs.dynatrace.com/docs/ingest-from/dynatrace-oneagent/oneagent-and-opentelemetry/configuration

Notes:
- Datadog warns that turning on span-kind-based entry detection "may increase the number of spans that generate trace metrics". The definition of "request" therefore changes the numbers, and a platform has to fix it and document it.
- Datadog's trace stats are computed in short time buckets in the Agent and stored as COUNT metrics. Rates are always count divided by window. The Agent's 10-second bucket size is an implementation detail **[unverified in docs]**.
- None of the three counts CLIENT spans as throughput for the calling service. Client spans measure dependency calls (see section 6).

## 2. Error rate

| | Datadog | New Relic | Dynatrace |
|---|---|---|---|
| Error definition (OTel) | Span `error=1`, mapped from OTel status ERROR. Native tracers mark server spans 5xx and client spans 4xx by default. Datadog's docs do not state the exact defaults; this is general knowledge **[unverified]**. The documented OTel-to-DD HTTP mapping is `http.response.status_code` → `http.status_code`. **[doc]** | Spans: SERVER/CONSUMER spans with `otel.status_code = ERROR`. Metrics: data points of `http.server.request.duration` that carry `error.type`. Older conventions use `http.status_code` (>=500). Recording an exception alone does **not** make a span an error. **[doc]** | Default span failure rules: `span.status_code == ERROR`, OR `http.response.status_code` in **500-599**, OR gRPC codes 2, 4, 12, 13, 14, 15, OR an exception that escapes the span. 4xx is not a failure by default. A request is successful if no rule matches. **[doc]** |
| Denominator | `hits` on the same span set: errors / hits. **[doc]** | All SERVER/CONSUMER spans, or the total count of the duration metric. **[doc]** | All requests of the service or endpoint. **[doc]** |
| Expected / ignored | Configurable per tracer. | Agents support **ignored** errors (never reported) and **expected** errors (reported, but excluded from error rate and Apdex), by status code or exception class. **[doc]** | Custom failure rulesets, evaluated top-down. Rules can force success on status OK or on specific exceptions. **[doc]** |

Sources:
- NR error-rate blog: https://newrelic.com/blog/observability/error-rate-opentelemetry-and-new-relic
- NR Java error config: https://docs.newrelic.com/docs/apm/agents/java-agent/configuration/java-agent-error-configuration/
- Dynatrace failure detection v2: https://docs.dynatrace.com/docs/observe/application-observability/services/service-detection/service-detection-v2/failure-detection-v2
- DD semantic mapping: https://docs.datadoghq.com/opentelemetry/mapping/semantic_mapping/

Important nuance from New Relic: in its errors inbox, a *transaction* is an error only if the **root SERVER span** has status ERROR. Child spans with ERROR do not count. Service error rate is therefore "entry span failed", not "any span in the trace failed".

Dynatrace's client-side HTTP failure default is 400-599 and its server-side default is 500-599 **[doc]**: https://docs.dynatrace.com/docs/dynatrace-api/environment-api/settings/schemas/builtin-failure-detection-service-http-parameters

## 3. Latency percentiles

| | Datadog | New Relic | Dynatrace |
|---|---|---|---|
| Structure | **DDSketch** distribution metric `trace.<op>` (recommended). The legacy `.duration` gauge "does not support percentile aggregations". **[doc]** | NRQL `percentile()` uses a proprietary log-scale, equal-width histogram with a **relative-error guarantee**. **[doc]** | Not documented. DQL `percentile()` exists, but the algorithm and error bound are unpublished. **[forum]** |
| Error guarantee | Relative error, not rank error. The DDSketch paper uses α = 1%. The production α is not published. **[doc + paper]** | Relative error depends on the data's max/min contrast. About 1.56% for 32–1K, 3.125% for 1K–1M, 6.25% for 1M–1T, and 12.5% beyond that. Returned as `relativeError` in the JSON results. **[doc]** | Unknown. Community posts say accuracy depends on bin and interval choices. **[forum]** |
| Cross-host / time aggregation | Sketches are fully mergeable, so the percentile is computed globally across all hosts, not as an average of per-host percentiles. **[doc]** | Merged histograms. **[doc]** | Server-side. **[unverified]** |

Sources:
- DD distributions: https://docs.datadoghq.com/metrics/distributions/
- DD DDSketch trace metrics: https://docs.datadoghq.com/tracing/guide/ddsketch_trace_metrics/
- DDSketch paper (VLDB 2019): https://www.vldb.org/pvldb/vol12/p2195-masson.pdf
- NR percentile error: https://docs.newrelic.com/docs/nrql/using-nrql/percentile-relative-error/ and https://docs.newrelic.com/docs/nrql/using-nrql/improvements-nrql-percentile

Key takeaway: the two vendors that document their percentiles merge distributions, never percentiles, and publish a relative-error bound. Averaging p99 across pods or across time is wrong in all three products.

## 4. Apdex

| | Datadog | New Relic | Dynatrace |
|---|---|---|---|
| Formula | (Satisfied + Tolerated/2) / Total | Same | Same |
| Satisfied | ≤ T (Datadog's wording is "below T") | ≤ T | ≤ T |
| Tolerating | T < x ≤ 4T | T < x ≤ 4T | T < x ≤ F (configurable) |
| Frustrated | > 4T **or the request returned an error** | > 4T **or a server-side error** (`apdex_f = 4 × apdex_t`) | > F. Errors count as frustrated only when the "consider errors" option is on (RUM/apps). **[doc]** |
| Default T | None documented; an admin must set T per service before Apdex is computed. Only for web services. **[doc]** | The docs use 0.5 s as the example value. The default is configurable per app and per key transaction. "Expected" errors do not hurt Apdex. **[doc]** | Application-specific thresholds. **[doc]** |

Sources:
- DD Apdex guide: https://docs.datadoghq.com/tracing/guide/configure_an_apdex_for_your_traces_with_datadog_apm/
- NR Apdex: https://docs.newrelic.com/docs/apm/new-relic-apm/apdex/apdex-measure-user-satisfaction/
- Dynatrace Apdex: https://www.dynatrace.com/news/blog/easily-measure-and-manage-user-experience-with-more-flexible-apdex-calculations/ and https://docs.dynatrace.com/docs/observe/digital-experience/custom-applications/additional-configuration/configure-apdex-custom

Implementation note: Apdex needs counts of requests at ≤ T and ≤ 4T. With histograms, T and 4T **must be exact bucket boundaries**. Otherwise the count has to be interpolated, and the score is then an approximation.

## 5. Sampling vs. RED correctness

| | Datadog | New Relic | Dynatrace |
|---|---|---|---|
| Native agents | Trace metrics are computed on **100% of traffic, regardless of ingestion sampling**. Sampling happens after the Agent computes stats. **[doc]** | APM agents produce timeslice metrics from all transactions. Spans/traces are sampled (adaptive). **[doc]** | Service metrics "are based on captured traces". With Adaptive Traffic Management (ATM) capture rate < 100%, low-volume requests can lose accuracy. This is "reflected in service metric calculations to avoid distortions", and accuracy is "statistically better" at low resolution and long timeframes. **[doc]** |
| OTel | If you sample in the SDK, APM metrics are computed on sampled data and are "potentially inaccurate". Put the `spanmetrics` / Datadog connector **before** `tail_sampling`. **[doc]** | Since January 2025, OTel golden metrics come from **unsampled OTel metrics**, not from sampled spans. "Spans are usually sampled, so they only provide a partial picture." Span-derived messaging metrics "may be affected by your sampling strategy". **[doc]** | Collector docs recommend computing metrics with `spanmetrics` on the **unsampled** pipeline before tail sampling, since tail sampling is not random and introduces bias. OpenPipeline can **extrapolate** metrics by the span sampling rate, but OTel spans often lack the metadata, which makes extrapolation "less effective". **[doc]** |

Sources:
- DD: https://docs.datadoghq.com/tracing/metrics/metrics_namespace/
- NR change to unsampled metrics: https://docs.newrelic.com/whats-new/2025/01/whats-new-01-13-otelmetrics/
- Dynatrace ATM: https://docs.dynatrace.com/docs/ingest-from/dynatrace-oneagent/adaptive-traffic-management/adaptive-traffic-management-saas-classic
- Dynatrace Collector sampling: https://docs.dynatrace.com/docs/ingest-from/opentelemetry/collector/use-cases/sampling
- Dynatrace OpenPipeline metric extraction: https://docs.dynatrace.com/docs/shortlink/openpipeline-stage-metric-extraction

New Relic also estimates the sampling rate as span throughput divided by metric throughput, and uses it to scale span-based breakdowns. It warns that this "works best when you're strictly sampling a percentage" and that sampling only error spans "may skew" results **[doc]**.

## 6. Service map and dependencies

| | Datadog | New Relic | Dynatrace |
|---|---|---|---|
| Edge source | Dependencies are "automatically inferred from span attributes collected on **client spans**". The client span keeps the base service name. Peer tags (`peer.service`, `db.system`, `server.address`, `peer.hostname`, ...) are aggregated with `compute_stats_by_span_kind` + `peer_tags_aggregation`. **[doc]** | External services come from CLIENT/PRODUCER spans **without** `db.system`. The external host comes from `server.address` (newer semconv) or `net.peer.name` (older). Line thickness = throughput. **[doc]** | Smartscape/service flow is built from PurePath caller/callee relationships. OTel: SDv2 rules over span attributes. The exact algorithm is not documented. **[doc partial / unverified]** |
| Uninstrumented peers | **Inferred services** for DBs, queues and external APIs. Name priority: `peer.service` overrides everything. DB name falls back from `peer.db.name` → technology-specific → `peer.hostname` → `peer.db.system`. IP-shaped values become `blocked-ip-address`. **[doc]** | DBs on the Databases page (CLIENT spans with `db.system`). Externals by host. | Database services are modelled from the **calling side** (client OneAgent). **[forum/study guide]** |
| Edge metrics side | Inferred-service metrics come from the **client side** (the caller's measured client spans). **[doc]** | Calls and response time from the caller (`apm.service.external.host.duration`, derived from `http.client.request.duration`). **[doc]** | Caller/callee from the PurePath. **[unverified]** |
| Caveats | The map needs complete traces with root spans and may be unavailable if spans are missing. **[doc]** | Mixed APM-agent and OTel services: the OTel service doesn't appear on the APM service's view. **[doc]** | n/a |

Sources:
- DD service map: https://docs.datadoghq.com/tracing/services/services_map/
- DD inferred services: https://docs.datadoghq.com/tracing/services/inferred_services/
- DD inferred-service opt-in: https://docs.datadoghq.com/tracing/guide/inferred-service-opt-in/
- DD service overrides: https://docs.datadoghq.com/tracing/guide/service_overrides
- NR external services: https://docs.newrelic.com/docs/apm/apm-ui-pages/monitoring/external-services/external-services-intro/
- NR OTel APM UI: https://docs.newrelic.com/docs/opentelemetry/get-started/apm-monitoring/opentelemetry-apm-ui/

Relevance for OTel: the Collector `servicegraph` connector pairs CLIENT/PRODUCER and SERVER/CONSUMER spans by parent-span ID. It creates "virtual nodes" from peer attributes (`peer.service`, `db.name`, `db.system`, `server.address`) when the server side is missing. An edge whose pairing times out is counted in an "expired" or "dropped" metric. Reference: https://github.com/open-telemetry/opentelemetry-collector-contrib/tree/main/connector/servicegraphconnector

## 7. Messaging (Kafka / RabbitMQ)

| | Datadog | New Relic | Dynatrace |
|---|---|---|---|
| Spans | PRODUCER = measured span; CONSUMER = service-entry span (counts as throughput). **[doc]** | PRODUCER for publish, CONSUMER for process. Consumers become **non-web transactions** built from span data. Messaging semconv 1.24. **[doc]** | Producer service and consumer (listener) service. OneAgent links the producer and consumer PurePaths across the queue. **[doc + forum]** |
| Links vs parent | Data Streams Monitoring (DSM) uses its own pathway-hash propagation rather than trace parentage. | Recommends **span links** from consumer to producer, with one link per message in a batch. Both linked traces must be sampled to show up. **[doc]** | PurePath continuation (parent-child). **[forum]** |
| Queue edges / lag | DSM: `data_streams.latency` with `pathway_type` *edge* (produce → consume, one hop) or *full* (origin → point). `data_streams.kafka.lag_seconds` and `lag_messages` per consumer group, topic and partition. **[doc]** | Queues & Streams Monitoring (GA June 2025): cluster/broker/topic/consumer-group topology. **[doc]** | Queue metrics through extensions and integrations. **[doc]** |

Sources:
- DD DSM: https://docs.datadoghq.com/data_streams/ and https://docs.datadoghq.com/data_streams/metrics_and_tags/
- NR traces best practices (span links): https://docs.newrelic.com/docs/opentelemetry/best-practices/opentelemetry-best-practices-traces/
- NR Queues & Streams: https://docs.newrelic.com/whats-new/2025/06/whats-new-06-25-streams-and-queues/
- Dynatrace queue concepts: https://docs.dynatrace.com/managed/observe/infrastructure-observability/queues/queue-concepts

Rule implied by all three vendors: consumer lag is a **broker-side metric** (committed offset vs. log-end offset), not a trace-derived metric. End-to-end latency comes from comparing the produce timestamp with the consume timestamp.

## 8. Databases and Redis

| | Datadog | New Relic | Dynatrace |
|---|---|---|---|
| Source | CLIENT spans with `db.system` / `db.name` become an **inferred DB service** (named from `db.instance` by default). The client span keeps the caller's service name. **[doc]** | CLIENT spans with `db.system` (or `db.system.name`). Metric `apm.service.datastore.operation.duration`, derived from `db.client.operation.duration` (semconv 1.33), with a span-derived fallback. Redis-specific 1.24 mapping. **[doc]** | Database service measured from the caller: statements, duration, fetch count, failures. **[forum/study guide]** |
| Metrics | Hits, errors and latency on client spans, grouped by peer tags. | Operation duration and throughput by `db.system`, `db.operation`, table / `db.query.summary`. | Per statement. |

## 9. Deployment tracking and version comparison

| | Datadog | New Relic | Dynatrace |
|---|---|---|---|
| Detection | The `version` tag (Unified Service Tagging). It can be set automatically from the container image tag (Agent ≥ 7.52). The OTel `service.version` is mapped to `version`. **[doc]** | Change-tracking markers (deployment events sent via API/CLI/CI), shown as vertical markers. **[doc]** | `DT_RELEASE_VERSION/STAGE/PRODUCT/BUILD_VERSION` env vars, or k8s `app.kubernetes.io/version` (pod labels only). Version sent only through events "can't be used to filter traces or metrics". **[doc]** |
| Comparison | RED graphs per version. Versions from the last 30 days. ML **Automatic Faulty Deployment Detection** (`tags:deployment_analysis`). **[doc]** | Golden-signal deltas before/after the marker. Up to 5 stacked comparisons. Event retention 13 months. **[doc]** | Release inventory, with service metrics split by version. **[doc]** |

Sources:
- DD deployment tracking: https://docs.datadoghq.com/tracing/services/deployment_tracking/
- DD version tracking: https://docs.datadoghq.com/tracing/version_tracking/
- NR deployments page: https://docs.newrelic.com/docs/apm/applications-menu/events/deployments-page
- NR change tracking: https://docs.newrelic.com/whats-new/2023/01/whats-new-1-31-change-tracking/
- Dynatrace version detection: https://docs.dynatrace.com/docs/deliver/release-monitoring/version-detection-strategies-latest

Correctness implication: version comparison only works if the metric series carries the version label. A deploy marker by itself cannot split metrics. The "before" and "after" windows need **equal length** and the **same traffic mix**, and the statistic used should be named (for example error-rate delta, or p95 delta with its error bound).

## 10. Log ↔ trace correlation and log patterns

| | Datadog | New Relic | Dynatrace |
|---|---|---|---|
| Fields | `dd.trace_id` / `dd.span_id` in **decimal, lower 64 bits** of the OTel 128-bit trace ID. Auto-injection exists for common loggers. **[doc]** | OTLP LogRecord `trace_id` / `span_id` → `trace.id` / `span.id`. Underscore keys parsed from bodies must be renamed. `service.name` is required for the service Logs tab. **[doc]** | `dt.trace_id` / `dt.span_id` (32 and 16 hex characters), either through OneAgent auto-enrichment or a `[!dt dt.trace_id=...,dt.span_id=...]` prefix. **[doc]** |
| Patterns | Log Patterns cluster on `message` and group by status and service, **based on a 10,000-log sample**. Varying tokens are highlighted. **[doc]** | ML-based log patterns, plus a "logs with no pattern" tab. Patterns can drive alerts and drop rules. **[doc]** | Not researched in depth. |

Sources:
- DD OTel log/trace correlation: https://docs.datadoghq.com/tracing/other_telemetry/connect_logs_and_traces/opentelemetry/
- DD log patterns: https://docs.datadoghq.com/logs/explorer/analytics/patterns
- NR OTel logs best practices: https://docs.newrelic.com/docs/opentelemetry/best-practices/opentelemetry-best-practices-logs
- NR log patterns: https://docs.newrelic.com/docs/logs/ui-data/find-unusual-logs-log-patterns/
- Dynatrace log enrichment: https://docs.dynatrace.com/managed/ingest-from/amazon-web-services/integrate-into-aws/aws-lambda-integration/opentelemetry-interoperability/log-enrichment

Correctness implication: Datadog's pattern counts come from a sample. Any pattern count the platform shows must say whether it is sampled or exact.

## 11. Data freshness, late data, clock skew, partial traces

| | Datadog | New Relic | Dynatrace |
|---|---|---|---|
| Accept window | Metric points must be no more than **10 min in the future and 1 h in the past**, unless historical ingestion is enabled. Historical ingestion is unavailable for distributions. For the same timestamp and tags, the last write wins. **[doc]** | Spans must arrive **within 60 min** to be indexed in the trace list. Spans older than 60 min but newer than 1 day are stored but not listed. Spans older than 1 day are dropped. OTLP spans older than 60 min are rejected with an error. **Clock skew** is named as a common cause. **[doc]** | Not documented in the sources checked. **[unverified]** |
| Partial traces | The service map is unavailable when root spans are missing. **[doc]** | Missing services are reported when they are uninstrumented or not sampled. There is an instrumentation-status page. **[doc]** | n/a |
| Usage latency | n/a | Usage (`NrConsumption`) is computed hourly and takes about 3 h to appear. **[doc]** | n/a |

Sources:
- DD submit metrics API: https://docs.datadoghq.com/api/latest/metrics/submit-metrics/
- DD historical metrics: https://docs.datadoghq.com/metrics/custom_metrics/historical_metrics
- NR missing trace data: https://docs.newrelic.com/docs/distributed-tracing/troubleshooting/missing-trace-data/

## 12. Cost and usage model

| | Datadog | New Relic | Dynatrace |
|---|---|---|---|
| Meters | APM **per host** (high-water mark, top 1% of hours discarded), plus **ingested spans per GB** (~$0.10/GB, with about 150 GB per host included), plus **indexed spans per million** by retention (15 days default). **[doc + third-party prices]** | **GB ingested** across all signals (100 GB/month free; about $0.35–0.40/GB Original, $0.55–0.60/GB Data Plus; sources conflict), plus users. **[doc]** | DPS: Full-Stack billed by **host memory GiB-hour** (0.25 GiB rounding, 4 GiB minimum). Traces are "Ingest & Process" per GiB (~$0.20/GiB), with an included volume per Full-Stack GiB. Retain is per GiB-day; Query is per GiB scanned. **[doc + third-party]** |
| Reporting | Usage page per product. | `NrConsumption` (hourly) / `NrMTDConsumption` events, queryable with NRQL. **[doc]** | Account management, plus billing usage events in Grail. **[doc]** |

Sources:
- DD billing: https://docs.datadoghq.com/account_management/billing/pricing
- DD price list: https://www.datadoghq.com/pricing/list/
- NR data ingest billing: https://docs.newrelic.com/docs/accounts/accounts-billing/new-relic-one-pricing-billing/data-ingest-billing
- NR usage queries: https://docs.newrelic.com/docs/accounts/accounts-billing/new-relic-one-pricing-billing/usage-queries-alerts/
- Dynatrace OTel licensing: https://docs.dynatrace.com/docs/ingest-from/opentelemetry/otel-consumption

Prices change, so treat the figures as indicative. What matters for the platform is the **metering unit**: bytes ingested per signal and per tenant, measured at a single defined point (pre- or post-compression) and stated.

## 13. eBPF and zero-code instrumentation

| | Datadog USM | New Relic eAPM (eBPF) | Dynatrace |
|---|---|---|---|
| Output | RED metrics under the operation names `universal.http.server` (inbound) and `universal.http.client` (outbound). No code changes; requires Agent + Unified Service Tagging. **Metrics, not traces.** Additional protocols and TLS decoding are in Preview. **[doc]** | Zero-code, language-agnostic APM on k8s/Linux (GA Dec 2025). Upgrade to full agents "when deeper insights, such as distributed tracing, are required". **[doc]** | OneAgent code modules use bytecode/runtime instrumentation (PurePath). eBPF is used for discovery (Discovery & Coverage), which does **not** measure latency, failures or throughput. **[forum]** |
| Caveats | Separate operation names, so USM numbers are not mixed with SDK trace metrics. Kernel and TLS constraints apply. | No distributed tracing at the eBPF tier. | n/a |

Sources:
- DD USM: https://docs.datadoghq.com/universal_service_monitoring/
- NR eBPF overview: https://docs.newrelic.com/docs/ebpf/overview/
- NR eAPM GA: https://docs.newrelic.com/whats-new/2025/12/whats-new-12-03-eapm-ga/
- Dynatrace community on eBPF: https://community.dynatrace.com/t5/Open-Q-A/Usage-of-eBPF-within-Dynatrace/m-p/284855

Correctness implication: Datadog keeps eBPF-derived RED **in a separate namespace** from SDK-derived RED. If both cover the same service, adding them double-counts. eBPF also sees encrypted traffic only when TLS decoding is supported, it sees network-level request boundaries (not routes) unless it parses the protocol, and its "errors" are based on status codes, with no span status available.

## 14. OpenTelemetry ingestion and semantic conventions

| | Datadog | New Relic | Dynatrace |
|---|---|---|---|
| Span kind → request | SERVER/CONSUMER/root = service entry. CLIENT/PRODUCER = measured. INTERNAL = none. Opt-in: `compute_top_level_by_span_kind` (Collector ≥ 0.100, Agent ≥ 7.53). **[doc]** | SERVER/CONSUMER = transactions. CLIENT (+ `db.system`) = databases. CLIENT/PRODUCER (no `db.system`) = externals. **[doc]** | SERVER/CONSUMER by default (OneAgent). SDv2 attribute rules for OTel (GA Oct 2025). **[doc]** |
| HTTP semconv | Maps `http.response.status_code` → `http.status_code`, `http.request.method` → `http.method`, `url.full` → `http.url`. **[doc]** | Both supported: HTTP server **1.23** (`http.request.method`, `http.server.request.duration`) and **1.20** (`http.method`, `http.server.duration`). Legacy `http.status_code` drives the error rate. **[doc]** | Failure rules use `http.response.status_code` (new). **[doc]** |
| Attribute precedence | n/a | Top-level `Span.*` > span attributes > scope attributes > resource attributes. **[doc]** | n/a |

Sources:
- DD service entry spans: https://docs.datadoghq.com/opentelemetry/mapping/service_entry_spans/
- DD semantic mapping: https://docs.datadoghq.com/opentelemetry/mapping/semantic_mapping/
- NR OTel data: https://docs.newrelic.com/docs/more-integrations/open-source-telemetry-integrations/opentelemetry/opentelemetry-view-your-data/
- NR OTLP traces best practices: https://docs.newrelic.com/docs/opentelemetry/best-practices/opentelemetry-best-practices-traces/
- Dynatrace service detection: https://docs.dynatrace.com/docs/observe/application-observability/services/service-detection

---

## Correctness requirements checklist (OTel Collector spanmetrics + VictoriaMetrics/Logs/Traces)

### A. What is a request (throughput)
1. **Service throughput = count of SERVER + CONSUMER spans** of that service. Root spans of other kinds count only if the platform states this. Never count CLIENT, PRODUCER or INTERNAL spans as service requests. *(All three vendors.)*
2. Store request counts as **monotonic counters** (`calls_total`) and compute the rate as `increase` / `rate` over an explicit window. Label the unit as req/s or req/min, never "requests" alone.
3. The UI must show the **window and step** used. A rate over 5 m and a rate over 1 m are different numbers.
4. Use `increase()` with care: VictoriaMetrics `increase` does not extrapolate, while Prometheus does. Document which semantics the platform uses. Missing series must show as "no data", not as 0.

### B. Errors
5. **Error = span status ERROR** on the entry span (SERVER/CONSUMER). As a fallback for instrumentations that leave status UNSET, also count `http.response.status_code` (or legacy `http.status_code`) **≥ 500** on SERVER spans. *(Dynatrace and NR defaults.)*
6. **4xx on SERVER spans is NOT an error.** 4xx on CLIENT spans **is** an error for the dependency edge. *(OTel semconv, Dynatrace client default 400-599.)*
7. Recorded exception events alone do **not** make a request an error (NR). An exception that escapes the entry span does (Dynatrace). Pick one rule, document it, and make it configurable.
8. Error rate = errors / requests over the **same span set, window and labels**. If requests = 0, show "no data", never 0% and never NaN shown as 0.
9. Support **expected / ignored** error rules (by status code or exception type) that remove matches from the error rate and Apdex but keep them for search. *(NR.)*
10. Service-level error rate counts **entry-span** failures only. A child-span error with a successful entry span is not a failed request. *(NR.)*
11. Normalise **both semconv generations** (`http.status_code` / `http.response.status_code`, `http.method` / `http.request.method`, `net.peer.name` / `server.address`, `db.system` / `db.system.name`) at ingest, for example with a transform processor. This avoids splitting series or losing errors. *(NR supports 1.20 and 1.23+.)*

### C. Latency and percentiles
12. Percentiles must come from **merged distributions** (histograms or sketches), never from averaging per-pod or per-interval percentiles. *(DD, NR.)*
13. With explicit-bucket histograms (spanmetrics default), `histogram_quantile` interpolates linearly inside a bucket. The UI must state the **bucket-boundary error**: the true value lies somewhere in (lower bound, upper bound]. Prefer **exponential histograms** (spanmetrics `exponential` mode, which has a relative-error guarantee like DDSketch and the NR histogram), or bucket layouts with a bounded relative width (≤ ~2–5% to match vendors).
14. A percentile that falls in the **+Inf bucket** must be shown as "> last bound", not as the last bound.
15. Show the sample count next to every percentile. Never show p99 from fewer than about 100 samples without a warning.
16. Average latency = `sum / count` over the same window. Never use the average of averages.

### D. Apdex
17. Apdex = (count ≤ T + 0.5 × count in (T, 4T]) / total, where **errors count as frustrated** regardless of latency. T is configurable per service (and optionally per endpoint).
18. **T and 4T must be exact histogram bucket boundaries**, or Apdex is computed directly from spans. Otherwise label it as approximate.
19. Expected errors are excluded from the frustrated count (NR).

### E. Sampling
20. **All RED, Apdex, service-graph and DB metrics must be computed from 100% of spans before any sampling.** In the Collector, `spanmetrics` and `servicegraph` sit **before** `tail_sampling` / `probabilistic_sampler`. *(DD, NR and Dynatrace docs all say this.)*
21. If SDK head sampling is on, the platform must **detect it** (W3C `tracestate` `ot=th:` threshold / `sampling.priority`) and either extrapolate by the adjusted count (`1/p`) with an "estimated" badge, or refuse to show exact counts.
22. Never derive counts from the trace store. Traces in VictoriaTraces are a sample. Any "count of traces" view must say "sampled traces".
23. Expose the **current sampling rate per service** (span throughput / metric throughput), as NR does. Warn when it is not uniform, for example with error-biased tail sampling.

### F. Service map and dependencies
24. Edges come from **CLIENT/PRODUCER → SERVER/CONSUMER pairing** (servicegraph connector). Edge request count, error rate and latency come from the **client side**, with the server side as fallback when the client is uninstrumented. Show which side was used.
25. Uninstrumented peers become **virtual/inferred nodes**. Name priority: `peer.service` > `db.namespace/db.name` > `server.address`/`net.peer.name` > `db.system`/`messaging.system`. **Collapse IP-literal peers** into one node, as Datadog does with `blocked-ip-address`.
26. Track and display **unpaired / expired edges** (servicegraph `dropped`/`expired` metrics). A map built from incomplete pairing must say so.
27. Client-side edge errors treat 4xx as errors (item 6). The callee's own error rate uses only its server-span rules. The two numbers may differ, and the UI must label each one.

### G. Messaging
28. PRODUCER spans are dependency calls. CONSUMER spans are requests of the consumer service. Support **span links** (consumer → producer) for edges, and do not require parent-child.
29. **Consumer lag comes from broker offsets** (for example a kafka exporter or receiver: `kafka_consumergroup_lag`), not from traces. Show it per group, topic and partition, in messages and (if available) seconds.
30. Produce → consume latency: compute it only from pairs where both timestamps exist. Warn about clock skew.

### H. Databases
31. DB calls = CLIENT spans with `db.system`/`db.system.name`. They are attributed to the **calling service**, with an inferred node per (`db.system`, `db.namespace`/`server.address`). Metrics: calls, errors, duration histogram, grouped by operation and a **low-cardinality** query summary or table. Never group by raw statement text.

### I. Deployments
32. Version = resource `service.version`, propagated as a metric label by spanmetrics `dimensions`. Deploy markers are separate events and cannot split metrics.
33. Version comparison uses equal-length windows, shows sample counts, and states the statistic (error-rate delta, p95 delta with its histogram error bound).

### J. Logs
34. Correlate on OTLP `trace_id`/`span_id`, plus parsed `trace_id`/`traceId`/`trace.id` from bodies, normalised to **32/16-character lowercase hex**. Do not truncate to 64 bits.
35. Log pattern counts must say whether they come from a sample (Datadog uses 10k samples) or all logs.

### K. Freshness and late data
36. Show **data freshness** (the age of the last sample) per panel. Treat the most recent incomplete bucket as partial: mark it, or exclude it from rate and percentile charts.
37. Define an **acceptance window** for late and future data (vendor norm: about 1 h in the past and 10 min in the future for metrics; NR rejects spans older than 60 min). Count rejected points in a self-metric. Never drop them silently.
38. Detect **clock skew**: a child span that starts before its parent, or negative durations. Flag the trace, never "fix" durations silently.
39. Mark **partial traces** (missing root, orphan spans) in the trace view.

### L. Usage and cost
40. Meter **bytes ingested per signal per tenant** (and spans and log records), measured at one documented point (decompressed OTLP payload, for example), with hourly granularity and a stated reporting delay (NR: about 3 h).

### M. eBPF and zero-code
41. Keep eBPF-derived RED in a **separate metric namespace or label** (`source=ebpf` vs `source=sdk`), as Datadog does with `universal.http.*`. Never sum the two sources for the same service. eBPF errors are status-code based only.

### N. General
42. Every number in the UI must be traceable to a query, a window and a definition (tooltip or "how is this computed").
43. **No data ≠ zero.** Gaps, missing series and division by zero must render as "no data".
44. Write a golden-dataset test for each rule above. Feed known spans (fixed counts, status codes, durations, span kinds, sampling) through the full pipeline and assert the exact or bounded values shown in the UI.

---

### Known gaps (no official vendor source found)
- Dynatrace's percentile algorithm and error bound, and its exact OTel service-metric derivation under SDv2.
- Datadog's default Apdex T (the docs require an admin to set it) and the exact default status-code error ranges of each native tracer.
- Precisely how the New Relic and Dynatrace maps pair client and server spans.
- Datadog's production DDSketch α (the paper uses 1%).

---

## How this platform computes RED

`apps/services/internal/redq` builds the MetricsQL for every RED number the
portal shows and the alerts evaluate, so every screen and every alert computes
a number the same way. Its rules:

- **Delta counters.** The spanmetrics connector emits DELTA metrics
  (namespace `oop.red`): each sample holds only the spans of its flush
  interval, so the calls in a window are `sum_over_time` over it, exactly,
  with no counter heuristics. Cumulative counters fail in three ways:
  `rate()` divides by the time between a series' own samples (a service
  active for 30 s of a 15-minute window shows 30x its average), `increase()`
  drops the first sample of a series born in the window, and an exponential
  histogram re-bucketed on a rescale is counted twice.
- **One sample per resolution.** The tenant VictoriaMetrics keeps one sample
  per series per resolution (`-dedup.minScrapeInterval`, the plan's metric
  resolution). A delta series must not be written more often: dedup keeps the
  last sample of each interval and drops the others with their calls
  (spanmetrics flushing every 15 s against a 60 s resolution counts about a
  quarter of the requests). The connector flushes once per resolution, and no
  window or step is shorter.
- **Rates and ratios.** A rate is calls divided by window seconds; ratios
  (error rate, Apdex) divide counts of the same window.
- **Requests and errors.** Requests are SERVER and CONSUMER spans; an error is
  span status ERROR (OpenTelemetry semantics: a 4xx on a server span is not an
  error).
- **Percentiles.** Durations are exponential histograms. `tenant-router` puts
  every data point on one fixed grid (scale 3, `router.MaxExpScale`) so
  VictoriaMetrics' `vmrange` buckets never collapse to zero width.
  Percentiles merge the buckets of every series before the quantile; `le`
  buckets (explicit histograms) are read too.
- **Apdex** (apdex.org, New Relic): satisfied is at most T, tolerating at most
  4T; everything else and every error is frustrated.
