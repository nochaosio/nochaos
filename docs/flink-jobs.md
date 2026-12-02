# Flink jobs

The stream jobs read Kafka and write aggregates the portal shows. They run on
a Flink session cluster, all from one jar (`oop-stream.jar`).

| Job | Package | Feeds |
|---|---|---|
| `usage-aggregator` | `stream/usage` | Overview live rates |
| `telemetry-insights` | `stream/insights` | Anomalies, top errors |
| `trace-analytics` | `stream/analytics` | Service map, failure patterns, deployments |
| `log-patterns` | `stream/logpatterns` | Log patterns |
| `schema-drift` | `stream/schema` | Schema changes |

Each job's version and state compatibility are in `apps/flink-jobs/jobs.yaml`;
shared code is in `stream/common`.

## Change a job

1. Change the code and its tests: `cd apps/flink-jobs && mvn verify` (or
   `make test`, which runs Maven in Docker).
2. Run it: `STREAM=1 make dev` builds the image and submits every job
   (`submit-jobs.sh`); `make stream-test` checks exact counts end to end,
   including a crash and replay.
3. Raise the job's `version` in `jobs.yaml` and add a line to
   `apps/flink-jobs/CHANGELOG.md`.

## State

A running job is upgraded with a savepoint: `submit-jobs.sh` stops the old
job with a savepoint and starts the new jar from it. That only works when the
state is compatible:

- Adding a field to an aggregate or a new operator is compatible.
- Changing a key, an operator UID or a state type is not: give the job a new
  `state` number in `jobs.yaml`, and it starts empty instead of from the
  savepoint (the release notes say what is lost).

## Add a job

Add the class under `stream/<name>`, its line in `jobs.yaml` and in
`submit-jobs.sh`, and a test with exact counts. An image built on top of this
one can add jobs from its own jar through `jobs.d/<jar>.jobs` without
touching this repository.
