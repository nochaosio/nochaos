# ADR 0006: data export runs as its own Kafka consumer

Status: proposed (2026-12-02), issue #35

## Context

Organizations, in the community edition and in the cloud, want a copy of
their logs, metrics, spans and events in their own S3-compatible bucket,
split into one folder per signal under a prefix they choose. The copy must
never put the main pipeline at risk: a slow, wrong or deleted bucket must
not slow ingestion down, block the stores or the Flink jobs, cause
duplicates in nochaos's own stores, or affect another organization. The
organization's data controls (LGPD masking) must apply before anything
leaves the platform, and in the cloud every organization has its own bucket
and credentials.

## Options

1. **An `awss3` exporter in the `pipeline` collector.** One static bucket
   for the whole installation, so no bucket per organization in the cloud;
   it runs before the masking (tenant-router applies it); and in the
   collector's fan-out a full exporter queue returns an error to the
   receiver, the client retries, and nochaos's own stores get duplicates.
   A slow bucket becomes an ingestion problem.
2. **A tee in tenant-router**, after the masking, into an in-memory queue.
   Adds memory and CPU to the hot path of every request, loses its buffer on
   restart, and a down bucket fills the router's memory.
3. **A separate `data-export` service in its own Kafka consumer group.**
   Kafka already carries every signal (on by default in Compose and Helm,
   the only path in the cloud). Another consumer group is invisible to the
   router and the Flink jobs; its retention is the buffer.

## Decision

Option 3: `apps/services/cmd/data-export`, package `internal/dataexport`,
consumer group `oop-data-export`, destinations in PostgreSQL
(`data_exports`) with the secret sealed (AES-256-GCM), configured through
`/api/data-export` and the portal, gated by `edition.Quota.DataExport`.

- At least once for a healthy bucket: Kafka offsets are committed only after
  every buffer holding those records was uploaded.
- A failing bucket gets a circuit breaker (1 to 15 minutes): its records are
  dropped and counted, the others and the offsets move on. Back-pressure
  never reaches Kafka or the pipeline.
- The same privacy cache as tenant-router; a policy that cannot be read
  means the record is not exported, never exported unmasked.
- Objects: gzipped OTLP/JSON Lines, Hive partitions by environment and UTC
  hour of export.
- The endpoint is guarded against SSRF with the prober's connect-time guard;
  private addresses only where the installation allows them (community).

## Consequences

- One more service (one Deployment, ~128 MiB idle). It reads every record of
  the four topics even when few organizations export; skipping costs a
  header lookup, not a decode.
- Lite installs (`NOCHAOS_LITE=1`, no Kafka) have no export until a second
  source exists (a bounded tee in tenant-router behind the same `Source`
  interface).
- Duplicates are possible after a crash or a rebalance; nothing is skipped
  while the bucket works. Data dropped while a bucket fails is not re-sent.
- nochaos-cloud sets `Quota.DataExport` per plan and runs the same image;
  later: AssumeRole with an external id instead of long-lived keys, Parquet
  output, GCS and Azure Blob.
