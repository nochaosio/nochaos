# Data export to your own bucket

An organization can have a copy of its telemetry written to **its own
S3-compatible bucket**: AWS S3, Cloudflare R2, Backblaze B2, MinIO, Ceph,
Garage, Wasabi and the like. Uses: long-term archive, compliance, a data lake
(Athena, DuckDB, Spark, ClickHouse `s3()`), or leaving nochaos with your
history.

nochaos keeps working exactly as before: the export is a **copy**, written
after your data controls ([Data privacy](modules/platform.md)) are applied, by
a service that cannot slow ingestion down. Decision and alternatives:
[ADR 0006](adr/0006-data-export.md). Issue: #35.

## Configure it

Portal: **Settings, Data export** (owners and admins), or the API:

| Call | What it does |
|---|---|
| `GET /api/data-export` | The destination (never the secret), its status and whether the plan allows it |
| `PUT /api/data-export` | Saves the destination. An empty `secret_key` keeps the stored one |
| `POST /api/data-export/test` | Writes and deletes `<prefix>/_nochaos/connection-test` with the values sent (saved or not) |
| `DELETE /api/data-export` | Removes the destination. Nothing in the bucket is deleted |

```json
{
  "enabled": true,
  "endpoint": "s3.us-east-1.amazonaws.com",
  "region": "us-east-1",
  "bucket": "acme-telemetry",
  "prefix": "nochaos/production",
  "use_tls": true,
  "path_style": false,
  "signals": ["logs", "metrics", "spans", "events"],
  "access_key_id": "AKIA...",
  "secret_key": "..."
}
```

Every change is in the audit log (`data_export.update`, `data_export.delete`).

### Bucket policy

Give the key **write access only**. AWS example:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {"Effect": "Allow", "Action": "s3:PutObject", "Resource": "arn:aws:s3:::acme-telemetry/nochaos/production/*"},
    {"Effect": "Allow", "Action": "s3:DeleteObject", "Resource": "arn:aws:s3:::acme-telemetry/nochaos/production/_nochaos/*"}
  ]
}
```

The `DeleteObject` statement only lets the connection test clean up after
itself; without it the test still passes and leaves one small object. How
long the bucket keeps data is yours to set, with a lifecycle rule.

## What lands in the bucket

```
<bucket>/<prefix>/
  logs/env=production/year=2026/month=12/day=02/hour=21/20261202T210509Z-data-export-7c9f-ab12-000042.jsonl.gz
  metrics/env=production/...
  spans/env=staging/...
  events/env=production/...
```

- **One folder per signal**: `logs`, `metrics`, `spans`, `events`, only the
  ones you chose.
- **Hive-style partitions** (`env=`, `year=`, `month=`, `day=`, `hour=`):
  Athena, Glue, DuckDB, Spark and ClickHouse read them without a crawler.
  `env` is the environment of the API key the data came in with; data
  without one goes to `env=unknown`.
- The hour is the **time of export** (UTC), not of the data: an object never
  spans partitions and late data never rewrites an old object.
- **Format**: gzipped JSON Lines (`Content-Encoding: gzip`). Spans, logs and
  metrics are one OTLP/JSON `Export*ServiceRequest` per line (the official
  OpenTelemetry JSON encoding, the one the Collector's `file` exporter
  writes and its `awss3` receiver reads back); events are one JSON object
  per line (`timestamp`, `event_type`, `environment`, `body`).
- The internal `tenant.id` attribute is removed; everything else is as
  ingested, after your data controls.
- Object names carry the writer and a sequence, so replicas never overwrite
  each other. Objects are at most `DATA_EXPORT_MAX_OBJECT_MIB` (64 MiB) before
  compression, and written at least every `DATA_EXPORT_FLUSH_INTERVAL` (60 s)
  while data flows.

Reading it back, DuckDB for example:

```sql
SELECT r.resource.attributes, s.name
FROM read_json('s3://acme-telemetry/nochaos/production/spans/env=production/year=2026/month=12/*/*/*.jsonl.gz', hive_partitioning = true) t,
     unnest(t.resourceSpans) AS u(r), unnest(r.scopeSpans) AS v(sc), unnest(sc.spans) AS w(s);
```

## How it works

```mermaid
flowchart LR
  pipeline[pipeline] --> kafka[(Kafka)]
  eventsgw[events-gw] --> kafka
  kafka -->|group oop-consume-* / pipeline| router[tenant-router] --> stores[(stores)]
  kafka -->|flink| flink[Flink jobs]
  kafka -->|group oop-data-export| exp[data-export]
  pg[(PostgreSQL: data_exports)] -.->|every 30 s and on change| exp
  redis[(Redis: privacy policy)] -.-> exp
  exp -->|PUT| bucket[(your bucket)]
```

`data-export` (`apps/services/cmd/data-export`, package
`internal/dataexport`) reads `otlp.traces`, `otlp.metrics`, `otlp.logs` and
`events.raw` in its **own consumer group**, `oop-data-export`. For each record:

1. The organization comes from the `x-tenant-id` header (the key of
   `events.raw`). No enabled destination for that signal: skipped without
   decoding, which is what almost every record costs.
2. The organization's data-control policy is applied (the same Redis mirror
   and cache as tenant-router). Policy unknown: the record is **not**
   exported, never unmasked (`dropped_bytes{reason="privacy_unavailable"}`).
3. The batch is split by environment and appended, compressed, to the
   buffer of (organization, signal, environment).
4. A buffer is uploaded when it reaches the object size; every buffer is
   uploaded at the flush interval, in parallel (`DATA_EXPORT_WORKERS`), and
   only then are the Kafka offsets committed.

### Guarantees and limits

- **The main pipeline never waits for a bucket.** The export is another
  consumer group of the same topics: the router and the Flink jobs do not
  see it, and nothing it does reaches the ingestion path. It runs as its own
  process, with its own memory limit.
- **At least once while the bucket works**: offsets are committed after the
  upload, so a crash or a rebalance may write a batch twice (dedupe on
  read if it matters, e.g. by `traceId` + `spanId`), never skip one.
- **A failing bucket costs only its own export.** An upload error pauses
  that organization's export for 1, 2, 4, 8, then 15 minutes (circuit
  breaker); meanwhile its records are counted as dropped and the others
  flow. The portal shows the S3 error (`AccessDenied`, `NoSuchBucket`...).
  nochaos still has the data in its stores; what was dropped is **not**
  re-sent later.
- **Bounded memory**: over `DATA_EXPORT_MAX_BUFFER_MIB` (256 MiB) of buffered
  data, everything is flushed early.
- A new installation (a new consumer group) starts at the end of the topics:
  the export starts at the moment it is turned on, it does not replay the
  Kafka retention.
- **Requires stream analytics** (Kafka), on by default. A lite install
  (`NOCHAOS_LITE=1`) has no export yet.
- Not exported yet: session recordings, RED metrics computed from spans,
  data from before the export was enabled.

### Security

- The secret key is sealed with AES-256-GCM, with the organization as
  additional data (a ciphertext copied to another row does not open). The
  key is `DATA_EXPORT_KEY` (64 hex characters) or, when it is unset, derived
  from `NOTIFY_KEY` with HKDF-SHA256, so existing installations need no new
  secret. The API and `data-export` must see the same keys.
- The API never returns the secret; errors shown are the S3 code and
  message, never the request.
- **The endpoint is user input**, so every connection is checked after name
  resolution, at connect time (DNS rebinding does not get around it): never
  loopback, link-local or cloud metadata, never the platform's own services
  (`DATA_EXPORT_DENY_HOSTS`, `DATA_EXPORT_DENY_CIDRS`). Private addresses are
  allowed in the community edition (an on-prem MinIO is the common case,
  `DATA_EXPORT_ALLOW_PRIVATE=true`) and refused in the cloud. No HTTP proxy
  is used, so the check cannot be bypassed through one.

## Community and cloud

| | Community | Cloud |
|---|---|---|
| Who configures | owners and admins | owners and admins, when the plan includes it |
| Plan gate | always on (`edition.Quota.DataExport`, `NoLimits`) | `Quota.DataExport` of the plan |
| Private endpoints | allowed (`DATA_EXPORT_ALLOW_PRIVATE`, default true) | refused |
| Runs as | `data-export` in `compose.stream.yaml`; `dataExport` in the `nochaos-stream` chart | one deployment for every organization, scaled up to the topics' partitions |

## Operating it

| Variable | Default | |
|---|---|---|
| `KAFKA_BROKERS` | `kafka:9092` | |
| `DATA_EXPORT_GROUP` | `oop-data-export` | consumer group |
| `DATA_EXPORT_TOPICS` | the four topics | comma separated |
| `DATA_EXPORT_FLUSH_INTERVAL` | `60s` | upload every buffer and commit |
| `DATA_EXPORT_MAX_OBJECT_MIB` | `64` | raw size that uploads one buffer early |
| `DATA_EXPORT_MAX_BUFFER_MIB` | `256` | all buffers together |
| `DATA_EXPORT_WORKERS` | `8` | parallel uploads |
| `DATA_EXPORT_KEY` | derived from `NOTIFY_KEY` | seals secrets; same value in the API |
| `DATA_EXPORT_ALLOW_PRIVATE` | community `true`, cloud `false` | |
| `DATA_EXPORT_DENY_HOSTS`, `DATA_EXPORT_DENY_CIDRS` | the platform's services | never reached |
| `LISTEN` | `:8095` | `/healthz`, `/metrics` |

Metrics (`/metrics`): `oop_data_export_records_total{signal,outcome}`
(`skipped`, `buffered`, `dropped`), `oop_data_export_bytes_total`,
`oop_data_export_objects_total`, `oop_data_export_upload_errors_total`,
`oop_data_export_dropped_bytes_total{reason}` (`destination_failing`,
`upload_failed`, `privacy_unavailable`, `decode`, `disabled`),
`oop_data_export_buffer_bytes`, `oop_data_export_flush_seconds`,
`oop_data_export_destinations`. Consumer lag of the group
`oop-data-export` tells whether it keeps up; add a replica (up to the
number of partitions) when it does not.
