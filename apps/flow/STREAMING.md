# Capture and continuous processing

This study started in a separate lab repository (telemetry-flow), now `apps/flow`. It uses no services, credentials or data from the original platform. The UI keeps the Kanagawa theme. The UI is in Portuguese; labels below are quoted exactly as shown, with an English gloss.

## Run

```sh
docker compose up -d --build
# Open http://127.0.0.1:18787

docker compose logs -f telemetrygen
docker compose stop telemetrygen  # stop only the generator
docker compose start telemetrygen
```

The Python generator continuously sends OTLP/HTTP JSON from **20 fictitious resources**: 20 spans, 20 logs and 20 metric points per cycle of about one second. It runs independently of the page and of the sessions. It is a generator from this project, not the official `telemetrygen` binary. Network reception and Flink processing are real.

The services restart with `unless-stopped`. Kafka and the session manifest use persistent volumes. `docker compose down` keeps these volumes; **`down -v` deletes the data**. A machine that is turned off generates no events.

## Architecture

```mermaid
flowchart LR
    G[20 fictitious resources] -->|OTLP HTTP JSON| R[Receiver]
    R -->|acks=all| K[Persistent Kafka]
    K --> C[Flink: bounded capture]
    C --> S[Frozen slice]
    S --> B[Flink SQL batch]
    K --> F[Flink: versioned filter]
    U[Filter change] -->|ordered barrier| K
    F --> Q[Continuous Flink SQL]
    Q --> V[Preview of up to 200 rows]
    B --> UI[UI]
    V --> UI
```

The API (`lab`) and the engine (`engine`) run in separate JVMs. The API receives OTLP and serves the UI; it forwards capture and SQL commands to the engine over the internal network. Restarting the engine keeps ingestion into Kafka going. The gateway re-resolves internal DNS periodically to follow service re-creations.

Kafka: topic `flow-telemetry-v2`, **six partitions**, one broker, retention of up to 24 hours / 2 GiB per partition (segment-based deletion). Events are distributed by identity, including those of a very busy service. The engine uses parallelism three, with local/global aggregation and mini-batches of 100 ms or 5,000 records. It is still a MiniCluster in a single JVM, not a distributed cluster of TaskManagers.

The v1 topic and the old volume are kept. New sessions use v2 and the `flow-engine-state` volume; old sessions are not migrated automatically. The configuration rejects a different partition count to avoid moving the boundaries of an active session.

## Mode 1: frozen capture

Choose `env` and/or `service.name` (exact match; both together use AND). Set count, bytes and time. OTLP mode reads new events from Kafka; reading starts at the position obtained when the job starts.

- `max_rows`: 1-10,000, default 64.
- `max_bytes`: 1,024-8,388,608, default 1 MiB; counts normalized JSON in UTF-8, not Java object overhead.
- `seconds`: 1-60, default 5; collection limit after the job is submitted, with an extra startup watchdog.
- Stops at the first limit reached or on user action.
- Keeps the **first matching events**, without overwriting the slice.
- The counters describe the records delivered to the controller until it stopped, not the whole Kafka topic.
- A record that would exceed the byte budget is not retained; the reason shows as `max_bytes`.
- The set stays frozen for five minutes, until another capture replaces it. All queries use this set.
- The visual SQL response is limited to 200 rows, but the query uses the whole capture.

The rate field appears only in the demo and controls the synthetic source. **It does not limit Kafka consumption**. The real capture uses retention and duration limits. The legacy "demo batch"/posted JSON mode is still limited to 500 source events and 64 capture results; it is not streaming.

```sh
curl -s http://127.0.0.1:18787/api/stream/start \
  -H 'Content-Type: application/json' \
  -d '{"source":"otlp","env":"prod","service.name":"checkout-api","seconds":30,"max_rows":1000,"max_bytes":1048576}'
# Poll GET /api/stream/{id}; then use capture_id:
curl -s http://127.0.0.1:18787/api/run \
  -H 'Content-Type: application/json' \
  -d '{"capture_id":"ID","sql":"SELECT signal, COUNT(*) AS n FROM telemetry GROUP BY signal"}'
```

## Mode 2: native streaming

The "Streaming contínuo" (continuous streaming) tab keeps a Flink job running, consuming Kafka. The query is not a series of polling batches. The one-second polling exists only between the browser and the result preview.

Besides the regular `telemetry` fields, these are available:

| Field | Meaning |
|---|---|
| `source_offset` | Kafka offset of the event, useful to audit the boundary of a change |
| `filter_version` | Version of the filter that accepted the event |
| `event_ts` | Event time with a five-second watermark for windows |

### Update the filter without restarting

"Aplicar filtro ao vivo" (apply filter live) publishes a control message to **every partition** of the data, in a single Kafka transaction. The Flink operator changes its filter when it consumes that message. Earlier events use the previous version; later events use the new one. The UI distinguishes the requested version from the version observed on all partitions. `rule_offsets` and `processed_offsets` are per-partition vectors; there is no global order. The `job_id` stays the same. The filter and its version take part in checkpoints.

**The query's accumulated state still exists.** Changing the filter does not rewrite earlier events or reset aggregations automatically. To separate results by filter:

```sql
SELECT service, filter_version, COUNT(*) AS events,
       ROUND(AVG(duration_ms), 2) AS avg_ms
FROM telemetry
GROUP BY service, filter_version
```

### Update SQL

Each SQL statement is validated/planned before the previous version is cancelled. A syntax or schema error keeps the active version. A valid version starts a **new job** and rebuilds its state by reading from the session's starting offset. The filter history is replayed as well. The UI shows "Aplicando SQL / novo job" (applying SQL / new job) and "Reconstruindo pelo Kafka" (rebuilding from Kafka); results of the previous version are removed from the preview when the new run starts.

There is no promise to swap an arbitrary SQL plan inside the same job, or to reuse incompatible state. The new query applies to the whole session history that passed the filters in effect at each point, and keeps processing future events. Output updates pause during the switch, without stopping Kafka ingestion. The "Ao digitar" (on typing) toggle waits 1.5 seconds after you stop typing; manual apply also exists.

The PoC does not migrate automatically via savepoint between different plans. A runtime error after validation shows as an interrupted session; it is not turned into a silent success. Non-deterministic queries (`CURRENT_TIMESTAMP`, random functions, etc.) can naturally produce different results on replay: use event data when you need reproducibility.

### Windows and late events

```sql
SELECT window_start, window_end, service, filter_version, COUNT(*) AS events
FROM TABLE(TUMBLE(TABLE telemetry, DESCRIPTOR(event_ts), INTERVAL '10' SECOND))
GROUP BY window_start, window_end, service, filter_version
```

The watermark allows five seconds of lateness. Events later than that may miss windows that are already closed. Windows advance with event time at the source, before the filter; with no traffic anywhere on the source, they may stay open. Queries without windows produce incremental updates. `UPDATE_BEFORE`, `UPDATE_AFTER` and `DELETE` are applied to the preview, instead of showing each update as a new final row.

### Continuous API

| Method/route | Body / purpose |
|---|---|
| `GET /api/continuous` | State, versions, offsets, job, schema, plan and preview |
| `POST /api/continuous/start` | `{ "env":"prod", "service.name":"checkout-api", "sql":"SELECT ... FROM telemetry" }` |
| `POST /api/continuous/filter` | `{ "env":"prod", "service.name":"payments" }` |
| `POST /api/continuous/sql` | `{ "sql":"SELECT ... FROM telemetry" }` |
| `POST /api/continuous/stop` | `{}` |

One continuous session per lab. Input records inspected in the browser: 30. Output preview: up to 200 rows. When rows leave the preview, `preview_evictions` signals that the view is partial. The JSON export covers the preview, not all processing. For complete output, the next iteration needs a durable sink.

## Consistency and recovery

- The receiver acknowledges the export after the Kafka acknowledgements. The idempotent producer reduces duplication from internal retries; OTLP client retries can duplicate events. There is no global OTLP deduplication in this version.
- The Kafka source and the filter state take part in Flink checkpoints every two seconds. Task failures get three recovery attempts.
- After a backend restart, the manifest restores the active session and rebuilds the query by **replay from its start**, not by automatically loading an external checkpoint. The preview is rebuilt along with it.
- If the starting offset has already left retention, the session fails explicitly. It does not silently start at a newer offset.
- Kafka and state live on local volumes; a single broker does not tolerate loss of the machine/disk.
- We do not claim end-to-end exactly-once: the OTLP receiver and the HTTP preview are not a complete transactional pipeline.
- There is no silent TTL expiration of SQL state. The budget is configurable; the defaults are 1 hour, 10 million records read, 1 million matches and 512 MiB read. The first limit reached ends the session with `phase=limited`, `limit_reason` and `result_complete=false`. Joins are rejected in this PoC to limit state growth.
- Rebuild time grows with history. Production will need per-tenant budgets, job isolation, idempotent/transactional sinks, and cardinality, failure and capacity tests.

## Test

```sh
# Docker build runs the JUnit tests.
docker compose build lab
npm ci
npm test
npm run test:recovery  # really restarts the lab container; run with no other tests active
npm run test:browser
```

Integration tests: OTLP input from the 20 resources; capture limits and reproducible queries; filter in the same job with offsets before/after the barrier; invalid SQL keeping the job; valid SQL doing replay; incremental aggregation without duplicate rows; a controlled burst of 5,000 events; real backend restart; desktop/mobile UI. Evidence in `artifacts/` (ignored by Git).

The tests use dedicated services to compare exact values even with the generator running. The 5,000-event run checks counts and visual limits; it does not certify a throughput of 100k events/s.

References: [Kafka connector 5.0.0 / Flink 2.2](https://nightlies.apache.org/flink/flink-docs-release-2.2/docs/connectors/datastream/kafka/), [checkpointing](https://nightlies.apache.org/flink/flink-docs-release-2.2/docs/dev/datastream/fault-tolerance/checkpointing/), [savepoints](https://nightlies.apache.org/flink/flink-docs-release-2.2/docs/ops/state/savepoints/).


## Manual send to test through the UI

In the Streaming contínuo tab, fill in `env=prod` and `service.name=checkout-api` and start the session. The 20 resources already send data continuously. To add three known spans (50 ms / HTTP 200, 350 ms / HTTP 200, 900 ms / HTTP 503):

```sh
python3 examples/ingest.py
python3 examples/ingest.py --continuous
# Or use another resource and the same filter in the UI:
python3 examples/ingest.py --service meu-servico --env dev --continuous
```

The script sends real OTLP to `/v1/traces`; `--endpoint` changes the URL. Use `Ctrl-C` to stop. To see them individually:

```sql
SELECT service, duration_ms, status_code,
  CASE WHEN status_code >= 500 THEN 'erro'
       WHEN duration_ms > 300 THEN 'lento'
       ELSE 'normal' END AS resultado
FROM telemetry
WHERE signal = 'span'
```

## Validate without affecting the main UI

A second compose project, with its own network, broker, volumes and sessions, can serve on `18788` while the main UI stays available on `18787`:

```sh
docker compose -p nochaos-flow-validation -f compose.yaml -f overrides/validation.yaml up -d --build
POC_URL=http://127.0.0.1:18788 npm test
POC_URL=http://127.0.0.1:18788 npm run test:browser
docker compose -p nochaos-flow-validation -f compose.yaml -f overrides/validation.yaml down
```

The `test:recovery` test restarts the main compose project by default; do not point it at the validation URL without adjusting the matching Docker project. The `test:load` run uses 100k events in each mode, also opens the browser, and records counts, visual limits, timings and memory samples in `artifacts/high-volume-result.json`. The visual input limit in capture is 64 cards; the SQL still receives the whole slice.

## Budgets and parallel operation

`POST /api/continuous/start` accepts `budget`:

```json
{"max_scanned":10000000,"max_matched":1000000,"max_bytes":536870912,"seconds":3600,"max_replay_events":1000000}
```

The allowed maximums are, respectively, 100 million, 10 million, 8 GiB, 3,600 seconds and 10 million. The limits are global to the session, not per partition. Bytes count the Kafka envelope, including records rejected by the filter. The match limit admits at most the configured count. When a budget is reached, admission stops immediately; there are up to 3.5 seconds to drain outputs before the job is cancelled. This does not guarantee that time windows close: the result remains a partial preview.

The admission ledger avoids counting repeated offsets again across attempts of the same job. It is local to the engine; it is not a transactional sink or an end-to-end exactly-once guarantee. Status offsets are observed boundaries, not confirmation that results were persisted. Capture and streaming do not promise a global order across partitions.

An SQL switch whose read history exceeds `max_replay_events` is rejected before the active version is cancelled. A syntactically valid query can still fail at runtime. Rebuilding after a restart re-reads the session history. Expired Kafka data prevents a complete rebuild.

Watermarks are generated per partition at the Kafka source before the filter, with a five-second delay and idleness detection at five seconds. The table uses `SOURCE_WATERMARK()`. So traffic that does not match the filter also moves the clock forward. Late events may be dropped by windows that are already closed; there is no side output for late events in this version.

The visual protection keeps 30 input events, sampled at most every 100 ms, and 200 output rows. This sampling is visual only. Aggregations receive all admitted events. Cardinality now has a conservative key budget at the aggregation input, described below. There is no exact per-query memory measurement; per-tenant isolation is still required in production.

## Scale and isolation validation

```sh
npm test
npm run test:recovery
npm run test:isolation
TARGET_RATE=300000 LOAD_SECONDS=15 npm run test:sustained
```

Run them sequentially: the tests use the single session and the failure tests restart services. The load generator limits in-flight requests and does not automatically retry ambiguous exports. The `artifacts/sustained-result.json` report separates target rate, accepted rate, observed processing, export latency and drain time. It does not claim the target was reached when the machine cannot sustain it.

For 300k events/s in production you still need replicated brokers, distributed TaskManagers, durable external checkpoints, per-tenant admission control, lag metrics, state quotas and a durable sink for complete results. Each current session reads the whole topic; more sessions multiply that cost. A shared routing layer by attributes should be evaluated before opening this to multiple users.

Event-time implementation references: [DataStream/Table integration in Flink 2.2](https://nightlies.apache.org/flink/flink-docs-release-2.2/docs/dev/table/data_stream_api/) and [watermarks and idle partitions](https://nightlies.apache.org/flink/flink-docs-release-2.2/docs/dev/datastream/event-time/generating_watermarks/).

## Read indicators and state protection (2026-11-07)

`GET /api/continuous` includes `progress`. An independent monitor queries the Kafka offsets about every second and keeps an in-memory snapshot; the HTTP route does not wait on a Kafka call. Fields:

| Field | Semantics |
| --- | --- |
| `available`, `sampled_at`, `sample_age_ms`, `error` | Measurement validity; unavailable after 5 s, an error or an SQL generation switch |
| `active` | Session still admits data |
| `incoming_positions_per_second` | Change in end offsets per second, including Kafka control records |
| `read_events_per_second` | Change in the ledger of records read, including control records and unselected events |
| `backlog_positions` | Sum of `max(0, end_offset - observed_offset - 1)` across partitions |
| `last_read_delay_ms`, `last_read_at` | Age of the Kafka timestamp at the moment of the last read, and the moment of that observation |
| `output_updated_at`, `output_age_ms` | Last change received from the SQL output and its age |

Backlog is an estimate by positions, not an exact count of pending events. The end and consumption snapshots are not atomic. Transactional records can leave small gaps. The last-read latency is not the worst delay across all partitions, nor end-to-end latency. It is independent of `event_time`. Data that is late on the OTLP clock does not artificially produce a huge read latency. A stable output or an open window can have a high age while reading is up to date. Rates restart after replay and are null when unavailable or when the session ends.

`budget` also accepts:

```json
{"max_state_keys":10000,"max_state_key_bytes":8388608}
```

Ranges: 1 to 100,000 combinations and 1 KiB to 64 MiB of UTF-8 JSON for the keys. The key set is global and bounded. A new combination is reserved only if it fits both limits, before the event is handed to the aggregation. Keys already known do not consume the budget again. Other limits can block admission of the record after this reservation; the counter is deliberately conservative. The API exposes `query_guard.stateful`, `key_combinations`, `key_bytes` and `policy`. Exceeding the budget ends the session with `max_state_keys` or `max_state_key_bytes`, without silently truncating the aggregate. The counter restarts when an SQL version rebuilds the session.

Validation uses the relational tree already resolved by the Flink planner, not regex over the SQL. `QueryGuard` crosses the planner classloader by reflection and is explicitly tied to version 2.2.1. Unknown operators are rejected. Upgrading Flink requires running the compatibility tests. Allowed constant-size aggregations: COUNT, SUM, AVG, MIN and MAX, without DISTINCT. SELECT DISTINCT uses the budget over the projected keys. Only one aggregation layer is allowed; multiple groupings, joins, unions, ranking, ordering, collections, expansions and clocks derived from windows are rejected. Plan/expression complexity is limited to 512 nodes.

Grouping expressions are bounded by the set of input columns that determine them. This can overestimate cardinality, including for LOWER, CASE or WHERE. In TUMBLE, window keys use the exact time bucket. The budget is cumulative per SQL version, even after windows close. It is not a TTL, nor an exact estimate of the internal bytes of Flink state. Stateless projections do not go through this key set; they keep the other budgets. Batch queries are not subject to this streaming policy.

Additional tests: `tests/protection.test.mjs`, `QueryGuardTest` and `LiveProgressTest`. `npm run test:diagnostics-failure` pauses Kafka for a few seconds to check that status keeps responding and reports the measurement as unavailable; then it restores the broker. Run the failure tests sequentially, with no manual session active.

The main summary separates query input, time and preview. `sql_elapsed_ms` measures the time of the current SQL version (including startup and replay), restarts on an SQL switch and freezes when the session ends; `session_elapsed_ms` measures the time since the session was created. Neither represents per-event latency. `matched` counts admission at the query input, not window completion or output persistence. In batch, `input_count` describes the supplied set and `elapsed_ms` the run; truncated outputs are marked as a preview.


## Condition filter, correlation and tracing (2026-11-08)

The filter is now a **selector** with three parts versioned together: `env`, `service.name` and `where`. The condition is a custom predicate (`Where.java`), evaluated on each event inside the filter operator, before the SQL and before any budget is consumed. It travels inside the per-partition transactional barrier and the checkpointed state, exactly like `env` and `service`. The grammar accepts table columns, `attributes.key`, numeric or text comparisons, `LIKE`, `ILIKE`, `REGEXP`, `IN`, `BETWEEN`, `IS [NOT] NULL`, `AND`, `OR`, `NOT` and parentheses, with a limit of 2,000 characters and 200 nodes. Comparisons with NULL are false. Syntax errors report the position and are rejected before touching the job (`POST /api/where/validate`).

Promoted columns: `trace_id`, `span_id`, `severity`, `span_status` and `body` no longer live only in `attributes`. Span status uses OTLP `status.code` (`OK`, `ERROR`, `UNSET`); severity uses `severityText` or, when missing, `severityNumber`. The log body is limited to 4,000 characters in the column. `attributes` does not repeat these fields.

Percentiles: `PERCENTILE(x, p)`, `P50`, `P95` and `P99` are aggregate functions with a histogram of 160 exponential buckets (factor 1.15, from 0.1 to about 4.6e8). Per-group state is constant, so QueryGuard accepts them alongside COUNT, SUM, AVG, MIN and MAX. The estimate interpolates within the bucket and is clamped to the observed minimum and maximum; retraction keeps counts but does not recompute the minimum and maximum. It is an explicit approximation, not an exact percentile.

Output tracing: per SQL version, the engine keeps up to 2,000 recent events by `event_id` and up to 1,000 grouping keys with three events each, plus the count per key. `POST /api/continuous/samples` receives an output row and returns the source event (non-aggregated query, with `event_id` in the output) or the group examples (GROUP BY columns present in the output; windows use `window_start` to find the bucket). Key identity uses the same canonical form as admission, so `1` in the input and `1.0` in the output match. When the output does not allow rebuilding the key, the response explains what to include in the SELECT instead of guessing.

Capture with rewind: `lookback_seconds` in `POST /api/stream/start` positions the read at `listOffsets(forTimestamp)` per partition, bounded by the available offsets. The capture is still subject to the same count, byte and duration limits. `GET /api/capture/export` returns the whole retained slice, with the filter that produced it.

UI: per-signal cards, times in the browser's time zone with UTC in the tooltip, editor with highlighting in both tabs, proportional bars on the first measure column, highlighting of changed cells, a per-window bar chart when there is `window_start`, a sparkline of the rates, per-tab query history, shortcuts between capture and streaming, and a shareable link that applies tab, filter, condition and SQL on open. The synthetic modes (generator, sample JSON and inserted JSON) sit behind `?dev=1`, which persists in the browser.

Canvas view (`/canvas`, `canvas.html`, `canvas.js`, `canvas.css`): the three stages as boxes on a board with pan, zoom and drag, connectors with count labels, and the same capture and streaming logic, using the same routes. The box layout is stored in the browser. The synthetic modes do not exist in this view; it always reads Kafka.
