# Telemetry Flow validation

Validation on 2026-11-08, with no access to the original platform. API and engine run in separate processes, Kafka has six partitions, Flink 2.2.1 runs with parallelism three. JSON reports and screenshots are in `artifacts/`.

## Result of the debugger evolution (2026-11-08)

Scope: condition filter (versioned predicate inside the job), canvas view (`/canvas`) with the three stages as draggable boxes, correlation columns (`trace_id`, `span_id`, `severity`, `span_status`, `body`), approximate percentiles (`P50`, `P95`, `P99`, `PERCENTILE`), tracing each output row back to its source events, capture with rewind in Kafka, slice export, batch on a warm cluster, and a UI with a symmetric layout in both tabs (per-signal cards, local times, editor with highlighting, bars, per-window chart, history, shortcuts between tabs and a shareable link).

| Check | Result |
| --- | --- |
| Docker build with JUnit | 42 tests passed (10 classes, includes `WhereTest`, `PercentileTest`) |
| API and integration (`npm test`) | 38 tests passed, includes `tests/debugger.test.mjs` |
| Desktop/mobile browser (`npm run test:browser`) | 28 checks passed, no JavaScript exceptions and no external network |
| Documentation and layout (`npm run test:docs`) | 5 checks passed |
| Real backend restart (`npm run test:recovery`) | 1 test passed, session restored with the selector (env, service, condition) |
| API/engine isolation (`npm run test:isolation`) | 1 test passed |
| Full visual walkthrough in headless Brave | No JavaScript errors; screenshots in `artifacts/` and in the session report |
| Canvas view (`npm run test:canvas`) | 11 checks passed: three boxes and connectors, capture with condition and rewind, labels on connectors, drag and navigate, batch and group drill-down, window with bars, live filter, mobile without overflow, no external network |

The debugger test checks, against the real lab: condition validation with the error position; condition applied in the versioned filter without replacing the job (`status_code >= 500 OR severity = 'ERROR'` followed by `attributes.http.route LIKE '/v1/pay%'`); correlation columns in the output; drill-down of a non-aggregated row returning the source event; `P50`/`P95`/`PERCENTILE` over 100 spans with durations from 10 to 1,000 ms (p50 between 400 and 600, p95 between 850 and 1,000); group drill-down returning 3 examples and the count of 100 events; TUMBLE window with a percentile mapped back to its bucket; rejection of `COUNT(DISTINCT)` without replacing the job; capture with `lookback_seconds=30` reading spans sent before the start; `GET /api/capture/export` with the correct filter; and a percentile in batch.

This test found and fixed one defect: the export described the filter of the last batch capture, not the filter of the live capture. The fix makes the live capture deliver its selector together with the retained rows.

## Measurements for this round

| Measurement | Result |
| --- | ---: |
| Batch of 16 events before the cluster is warm | 0.73 s |
| Batch after warm-up (three consecutive runs) | 0.27 / 0.28 / 0.32 s |
| First query after restarting the engine (includes starting the cluster) | 2.7 s |
| OTLP capture with condition and 30 s rewind | 5.7 to 6.2 s, 279 to 339 events retained |
| First streaming output after start | 19 ms to 2.4 s, depending on whether the job was already warm |
| Live filter switch until version 2 is observed on all partitions | under 6 s |

Batch times come from the same local lab with 10 CPUs and do not represent cluster latency. The warm cluster is a single MiniCluster per engine process, with 128 MiB of network memory; `FLOW_WARM_BATCH=0` restores the previous behavior.

## What changed in existing tests

- `ContinuousTest` now indexes `source_offset`, `filter_version` and `source_partition` through the `Engine.BASE` constants, because five columns were promoted.
- `tests/protection.test.mjs` groups by `body` instead of `attributes` in the key-bytes test, because the log body no longer lives in `attributes`.
- `tests/browser.mjs` opens the page with `?dev=1` to exercise the synthetic modes, which are hidden in normal use, and gained checks for per-signal cards, input export, condition, link, drill-down of an aggregated row and the per-window chart.

## Reproduce

```sh
docker compose up -d --build
npm test
npm run test:recovery
npm run test:isolation
npm run test:browser
npm run test:docs
npm run test:canvas
```

Run them sequentially. The recovery tests stop lab services; the tests share the single continuous session. The browser and canvas tests start a continuous session; if one of them fails midway, stop the session (`POST /api/continuous/stop`) before the next one, or the following tests get 409.

Note on stability: during this round the browser test failed three times at different points when run right after engine rebuilds, and passed fully when the lab was idle. The failures were timeouts or a busy session, not incorrect results. The first batch after an engine restart pays for the warm cluster startup (about 2 s).

---

# History: scale validation (2026-11-06)

## Result of the scale evolution

| Check | Result |
| --- | --- |
| Docker build with JUnit | 20 tests passed |
| API and integration | 27 tests passed |
| Restart and isolation | 2 tests passed |
| Load with browser | 2 tests passed, 100k events per mode |
| Desktop/mobile browser | 19 checks passed |
| Documentation and layout | 5 checks passed |
| Run with a 300k events/s target | 2,688,000 events accepted and aggregated exactly; target not reached |

The tests check distribution across the six partitions, global limits on matches, reads, bytes and duration, rejection of expensive replay while keeping the job, per-partition barriers, and window closing even without new events matching the filter. Stopping the engine kept ingestion available: the aggregate went from 25 to 75 after recovering 50 events received during the outage. Restarting only the API kept the job, and five more events brought the aggregate to 80.

## 15-second run

Target requested from the generator: 300,000 events/s, batches of 500 OTLP/HTTP JSON logs, up to 16 exports in flight. The generator for the 20 resources kept running. The test limits concurrency and measures the effective rate; it does not claim it sent 300k/s when the system accepted less.

| Measurement | Result |
| --- | ---: |
| Accepted / rejected | 2,688,000 / 0 |
| Ingestion including pending exports | 15,027 ms |
| Average ingestion rate | 178,878 events/s |
| Rate observed until the aggregate was complete | 154,678 events/s |
| Drain after the last ingestion acknowledgement | 2,351 ms |
| Export p50 / p95 / p99 | 40 / 79 / 130 ms |
| Highest observed latency of the status query | 48 ms |
| Largest input / output preview | 30 / 1 |
| Final SQL count | 2,688,000 |

Docker environment with 10 CPUs and about 8 GiB available. Limits: API 2 CPUs / 1.25 GiB, engine 4 CPUs / 3.5 GiB, Kafka 1 CPU / 1 GiB. Samples after the load: API 273 MiB, engine 1.25 GiB and Kafka 479 MiB; these samples do not represent peaks.

Evidence: `artifacts/sustained-result.json`. The short duration, small logs, a COUNT query and a single user do not certify sustained capacity or high-cardinality queries. The 300k/s target requires a test on a distributed cluster, with representative payloads, mixed traffic, windows, failures and concurrent users.

## Capture and streaming with 100k events

The wide capture retained exactly 10,000 unique events, 3,158,853 bytes; repeated queries returned the same count. With a 4,096-byte budget, it retained 13 events / 4,078 bytes and stopped on `max_bytes`. The UI stayed limited to 64 cards.

In streaming, filter and SQL changes during the send kept the total: 15,013 events on filter version 1 and 84,987 on version 2, 100,000 in total. The output showed two aggregated rows. The input preview is now sampled by time and showed five events in this short run. The headless browser recorded a maximum frame interval of 16.8 ms; this is a local observation, not a guarantee for every device.

Burst ingestion: 139,860 events/s in capture and 140,647 events/s in streaming. Scenarios including query/checks: 4,942 ms and 5,024 ms. Evidence: `artifacts/high-volume-result.json`.

## Reproduce

```sh
docker compose up -d --build
npm test
npm run test:recovery
npm run test:isolation
npm run test:load
npm run test:sustained
npm run test:browser
npm run test:docs
```

Run them sequentially. The recovery tests stop lab services; the load tests use the single session. Architecture and limits are documented in [STREAMING.md](STREAMING.md), and the user guide is available at `/docs`.

---

# History of the previous validation

Local validation on 2026-11-05. Apache Flink 2.2.1 / Java 21 engine, isolated Kafka, OTLP/HTTP JSON input. No service of the original platform was used.

## Processing

| Layer | Result |
|---|---|
| JUnit in the Docker build | 15 tests: engine, capture, limits, OTLP and ordered filter barrier |
| API and integration | 20 tests passed, including an aggregate of 5,000 events |
| Event-time window | 1 test passed: 10-second window closed by the watermark |
| Recovery | 1 test passed with a real restart of the backend container |
| High volume | 2 tests passed, 100,000 events in each mode |

Recovery kept the session ID and starting offset, rebuilt the aggregate of 25 events without duplication, and moved to 30 after receiving five more. The new job has a different ID: process recovery uses replay, not automatic loading of the previous checkpoint.

The update tests verified that the filter changes without replacing the job, that the boundary is identified by offset, and that events get the correct version. Invalid SQL kept the job. Valid SQL created a new version, replayed the filter history and returned exact counts. `UPDATE_BEFORE`/`UPDATE_AFTER` updated the aggregates without duplicating rows.

## Load of 100k events per mode

OTLP run with four concurrent senders, batches of 500 logs, test-only services, and the generator for the 20 resources running at the same time. Backend limited to 2 CPUs / 4 GiB; Kafka to 1 CPU / 1 GiB. Values are specific to this local run, not an SLA.

| Measurement | Capture | Streaming |
|---|---:|---:|
| Events sent | 100,000 | 100,000 |
| Ingestion time | 1,973 ms | 1,536 ms |
| Rate observed during the burst | 50,684 events/s | 65,104 events/s |
| Scenario time, including checks | 7,069 ms | 7,147 ms |
| Expected and confirmed result | 10,000 unique events retained | 100,000 events aggregated |
| Input rows/cards in the UI | 64 | 30 |
| Aggregate output rows | 1 | 2, split by filter version |

In the wide capture, `max_rows=10000` and `max_bytes=8388608`: it stopped on count, retaining 3,159,028 bytes. Two queries on the same slice returned `COUNT(*)=10000` and `COUNT(DISTINCT event_id)=10000`.

Another scenario limited the slice to 4,096 bytes. It retained 13 events / 4,066 bytes and the reason was `max_bytes`. The event that would exceed the limit was left out.

In streaming, the filter and the SQL were changed during the load. The final result had 11,500 events on filter version 1 and 88,500 on version 2, exactly 100,000 in total. The final SQL version was 2. No aggregate row was dropped from the preview by the visual limit.

Memory samples: backend 403 MiB before the capture, 1.333 GiB after the capture and 1.545 GiB after streaming; Kafka about 353-359 MiB. These are samples, not certified peaks. The headless browser recorded 1,031 frames, with a largest interval of about 16.8 ms, and no JavaScript exceptions in the scenario. This does not guarantee the same performance on every device/browser.

**A burst of 100k events does not prove sustained throughput of 100k events per second.** There were no long-running runs, multiple tenants, arbitrary high cardinality, broker/disk loss or end-to-end exactly-once tests.

## UI

All 18 checks of the browser test passed, using the real backend, with no mocks or response interception. One extra check confirmed the same width/height for the three panels and the vertical centering of icons, numbers and titles, with no mobile overflow. It checks:

- Kanagawa theme, square surfaces, absence of the removed helper text and of the rejected separator characters.
- Larger, centered and animated connectors.
- Custom JSON, four SQL presets, input/output inspection and physical plan.
- SQL errors without showing old output as a new run.
- Editor persistence, capture with manual stop, and queries over the slice.
- Streaming, filter in the same job, SQL with replay, the **Iniciar streaming** (start) button disabled and **Encerrar** (stop) red while running.
- Desktop 1512 x 982 and mobile 390 x 844 without horizontal overflow.

The final UI tests run on the separate `nochaos-flow-validation` compose project, port 18788, to keep the session on the main port 18787 available.

## Evidence

Local files generated in `artifacts/`, ignored by Git:

- `junit-results.txt`, `http-results.json`, `stream-result.json`, `otlp-result.json`.
- `continuous-result.json`, `recovery-result.json`, `throughput-result.json`.
- `high-volume-result.json`: measurements and results of the 100k-events-per-mode run.
- `browser-results.json`: final checks and JavaScript errors.
- `flow-load-capture.png`, `flow-load-streaming.png`: browser during the load run.
- `flow-compact-capture.png`, `flow-compact-streaming.png`: compact layout.
- `flow-continuous-desktop.png`, `flow-continuous-mobile.png`: responsive streaming.

Commands and semantics are in [README.md](README.md) and [STREAMING.md](STREAMING.md). `examples/ingest.py` ran against the receiver: three spans accepted, durations of 50, 350 and 900 ms, status 200, 200 and 503. The permanent generator sends all three signals from 20 fictitious resources.


## Documentation and minimalist UI (2026-11-06)

`npm run test:docs` passed five integrated checks: Markdown with the correct HTTP content type, Mermaid rendered with seven nodes, theme and navigation, responsiveness, the **Executar lote** (run batch) button centered, removal of the stages strip and of the redundant initial state, footer showing only flow, ingestion on one line, modal with equal margins and headers aligned with values. No JavaScript errors and no external requests.

Evidence: `artifacts/docs-results.json`, `flow-docs-desktop.png`, `flow-docs-mobile.png`, `flow-modal-aligned.png`, `flow-minimal-mobile.png`. The earlier screenshots of the stages show a previous version of the UI; that strip was removed at the user's request.
