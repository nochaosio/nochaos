# Flink jobs changelog

One section per job and version (versions in `jobs.yaml`).

## schema-drift 0.1.1

- The schema sink no longer rewrites unchanged attribute rows every minute:
  a row is updated when its type, cardinality or first sighting changes, or
  when its last_seen is more than 5 minutes behind. On a busy installation
  it was hundreds of UPDATEs a second and most of PostgreSQL's CPU. State
  unchanged (state stays 1).

## 0.1.0 (all jobs)

First versioned release of usage-aggregator, telemetry-insights,
trace-analytics, log-patterns and schema-drift.
