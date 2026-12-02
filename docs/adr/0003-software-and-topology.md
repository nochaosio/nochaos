# ADR 0003: software apart from topology

Status: accepted (2026-11-24)

## Context

Scaling the managed service and running on one small machine are different
problems. Mixed into the product code, each one slows the other down.

## Decision

- **Software** (platform, plugins) does not know where it runs. It depends on
  interfaces with more than one driver:

  | Piece | Light driver | Scaled driver |
  |---|---|---|
  | Ingestion queue | in memory, buffered on disk | Kafka |
  | Stream aggregation | in process | Flink |
  | Telemetry stores | one ClickHouse | VictoriaMetrics, VictoriaLogs, VictoriaTraces, ClickHouse |
  | Objects | local disk | S3 (Garage) |
  | State and cache | memory | Redis |

- **Topology** lives apart from the product code: public profiles (single,
  ha) and the private managed service. They consume released versions only.
  Amended by [ADR 0005](0005-one-repository.md): the public topology is
  `deploy/` in this repository (it was the `nochaos-deploy` repository,
  deleted on 2026-12-01), and the managed service's is `deploy/` in the
  private `nochaos-cloud`.
- An installation tells the platform its **capabilities**; plugins declare
  the ones they require. Missing capability: the plugin is unavailable there.
- The cloud pins the versions it runs, so the public code can move ahead of
  it and an upgrade is a version change that can be reverted.

## Consequences

- The light drivers are real engineering work (above all, in-process
  aggregation). Until they exist the single-machine profile is planned, not
  shipped, and the documentation says so.
- Database migrations are forward-only and compatible with the previous
  version, because two versions run together during an upgrade.
