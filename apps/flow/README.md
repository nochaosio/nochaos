# Telemetry Flow

An isolated lab to explore telemetry with **Apache Flink 2.2.1**, Kafka and a UI in the nochaos Kanagawa theme. It has two modes: a frozen capture for repeatable exploration, and native streaming with a live filter and versioned queries. The filter accepts an arbitrary **condition** over columns and attributes, correlation identifiers are columns, approximate percentiles are available, and every output row can be traced back to the events that produced it.

The UI is in English. Button and field names below are quoted exactly as the UI shows them.

**In-app guide: [localhost:18787/docs](http://localhost:18787/docs)**, written in `public/docs.md`, with Mermaid served locally. **Canvas view: [localhost:18787/canvas](http://localhost:18787/canvas)**, the same three stages as draggable boxes on a board.

**[Architecture, semantics, APIs and limits: STREAMING.md](STREAMING.md)** / **[Test results: VALIDATION.md](VALIDATION.md)**

## Start

```sh
docker compose up -d --build
```

Open **http://127.0.0.1:18787**. The build runs the Java tests. The environment includes a Java 21/Flink backend, Kafka, an Nginx gateway and a continuous generator of **20 fictitious resources** that sends spans, logs and metrics over OTLP/HTTP JSON. Reserve about 5 GiB for the services, plus space for the images.

Only the gateway publishes a port on localhost. Kafka, the engine and the generator use their own internal network. There is no connection to the original platform, production credentials or existing brokers. The Kafka and session volumes belong to this lab.

```sh
docker compose logs -f telemetrygen
docker compose logs -f lab
docker compose stop telemetrygen   # stops only the generator
docker compose start telemetrygen
docker compose down               # keeps the volumes
```

## Test through the UI

### Frozen capture

1. Fill in `env=prod`, `service.name=checkout-api` and, optionally, a **Condition** such as `status_code >= 500 OR severity = 'ERROR'`. **Start from** starts reading from the recent past in Kafka.
2. Set the maximum number of records, size and duration. Click **Capture events**.
3. The capture keeps the first matching events and stops when it hits any limit. You can also stop it manually.
4. Run different queries over the same slice. The SQL uses all captured records, even when the input preview shows only 64.
5. Inspect input/output and the Flink plan, download the JSON output, or use **Export input** to get all retained events. The slice expires after five minutes. **Follow live** carries the filter, condition and SQL over to streaming.

### Continuous streaming

1. Open the **Streaming** tab, choose the filter and click **Start streaming**.
2. Watch events come in and results change. Try the presets **Enrich**, **Aggregate** and **10 s window**.
3. Change the service and click **Apply filter live**: the job stays the same, and a new filter version applies to the next events.
4. Edit the SQL and click **Apply SQL**: we validate the query and create a new version, rebuilding the state from the start of the session. Ingestion continues during the switch.
5. Use `filter_version` in the `GROUP BY` when you want to separate aggregates from different filters. The session stays active when you close and reopen the page.
6. Click an output row to see the source event, or up to three recent events from the group. With `window_start` in the output, per-window bars appear above the table. **Freeze last 30 s** creates a capture with the current filter.

The synthetic demo mode and the **Insert JSON** option are still available in capture. They do not represent production data.

## Language and schema

The language is **Flink SQL**. Results come from the real engine, with a `job_id` and a physical plan, not from an interpreter in the browser. The API accepts queries only: it does not run DDL, INSERT, UDF installation or multi-statement scripts. Continuous mode rejects joins in this version.

| `telemetry` column | Type / meaning |
|---|---|
| `event_id` | STRING |
| `event_time` | TIMESTAMP, UTC |
| `service` | STRING, normalized from `service.name` |
| `signal` | STRING: span, log, metric |
| `metric` | STRING: operation/metric name |
| `value` | DOUBLE |
| `duration_ms` | DOUBLE |
| `status_code` | INT |
| `environment` | STRING |
| `attributes` | STRING containing JSON; query it with `JSON_VALUE` |
| `trace_id`, `span_id` | STRING, from spans and correlated logs |
| `severity` | STRING: TRACE, DEBUG, INFO, WARN, ERROR, FATAL, logs only |
| `span_status` | STRING: OK, ERROR, UNSET, spans only |
| `body` | STRING, log body up to 4,000 characters |
| `source_offset` | BIGINT, continuous streaming only |
| `filter_version` | BIGINT, continuous streaming only |
| `event_ts` | Event time with a 5-second watermark, streaming only |

Missing numeric fields are NULL. `attributes` is an object in the input JSON and a STRING in SQL. Use backticks for reserved identifiers, such as `` `value` ``. Metric units are not converted automatically. Besides the standard aggregations, `P50(x)`, `P95(x)`, `P99(x)` and `PERCENTILE(x, p)` compute approximate percentiles with a fixed-size histogram (15% buckets).

The filter **condition** is a predicate evaluated on each event before the SQL: the columns above, `attributes.key`, comparisons, `LIKE`/`ILIKE`/`REGEXP`, `IN`, `BETWEEN`, `IS NULL`, `AND`/`OR`/`NOT`. `POST /api/where/validate` with `{where}` validates the syntax and reports the error position.

```sql
SELECT event_id, service,
       ROUND(duration_ms / 1000, 3) AS duration_s,
       JSON_VALUE(attributes, '$.http.request.method') AS method
FROM telemetry
WHERE status_code >= 500
```

## Supporting APIs

The full APIs for both modes are in [STREAMING.md](STREAMING.md).

- `GET /api/health`: process availability and version. It does not replace running a job to test the engine.
- `GET /api/ingest/status`: resource inventory, per-signal counters and a diagnostic buffer.
- `POST /v1/traces`, `/v1/logs`, `/v1/metrics`: a subset of OTLP/HTTP JSON (spans, logs, gauge and sum). Up to 256 KiB / 1,000 events per export and 8 KiB per normalized event. Protobuf/gRPC and some OTLP types are not supported.
- `POST /api/capture`: demo/normalized JSON, filter required (`env`, `service.name` or `where`), up to 500 source events and 64 retained. The synthetic source is used when there are no `rows`. `GET /api/capture/export?capture_id=` returns all retained events of the current capture.
- `POST /api/run`: `{sql,capture_id}` queries the slice; `{sql,rows}` still accepts up to 64 records directly. Output up to 200 rows, SQL up to 8,000 characters, 45-second timeout.
- `POST /api/stream/start` and `GET /api/stream/{id}`: a bounded capture over the stream, not the continuous SQL session. Accepts `where` and `lookback_seconds` (0 to 300) to start reading in the past.
- `/api/continuous/*`: native SQL session, versions, dynamic filter (`env`, `service.name`, `where`) and shutdown. `POST /api/continuous/samples` with `{row}` returns the source event or group examples for an output row.

JSON content type and same origin for browsers. Errors are JSON `{error}`; the gateway may return HTML when the backend is unavailable. One capture/batch job at a time (429 on concurrency), plus one continuous session per lab. This is not an authenticated multi-user service.

## Tests

With Node.js 24 and the lab running:

```sh
npm ci
npm test
npm run test:recovery  # restarts the real backend; do not run in parallel
npm run test:load      # 100k events per mode + browser
npm run test:browser
npm run test:debugger  # condition, correlation, percentiles, drill-down, rewind and export
npm run test:canvas    # canvas view: capture, batch, drag, navigate, streaming and drill-down
```

**Fast tests (CI):** `npm run test:fast` runs `ui-static` (no server: English-only strings, no middle dot) plus `http`, `capture` and `stream` against one standalone lab process with no Kafka (`docker run -p 127.0.0.1:18798:8787 <image>`, then `POC_URL=http://127.0.0.1:18798 npm run test:fast`). It takes about 10 seconds.

**Full compose only:** `continuous`, `debugger`, `window` (need Kafka), `otlp` (needs the 20-resource generator), `recovery`, `isolation`, `protection`, `throughput`, `scaling`, `high-volume`, `diagnostics-failure`, `sustained` and the browser suites (`browser`, `canvas`, `docs`).

`CHROME=/path/to/chromium` sets the browser; by default it looks for Brave on macOS or `/usr/bin/chromium` on Linux. `POC_URL` changes the address the tests use. `LOAD_EVENTS` changes the load test volume (default 100,000; the full scenario needs at least 25,000 and up to 100,000 matches).

The build `docker build --target build -t nochaos-flow-tests .` runs JUnit with real Flink jobs. JSON evidence and screenshots go to `artifacts/`, which Git ignores. No UI test mocks the engine.

Protections, late-data semantics, recovery guarantees and capacity limits are documented in [STREAMING.md](STREAMING.md). A burst of 100k events **is not the same as sustaining 100k events per second**.

The UI uses JetBrains Mono served locally, with no dependency on external fonts. Files and the OFL-1.1 license are in `public/fonts/`; the regular and bold faces are embedded in the CSS so the UI works offline.

Documentation and alignment checks: `npm run test:docs`. Mermaid 12.3.0 ships in `public/vendor/` with its license, so the browser loads no external scripts.

## Engine scale and isolation

The compose setup runs the API/ingestion and the Flink engine as separate processes, uses six Kafka partitions and parallelism three. The session has global limits on reads, matches, bytes, time and replay cost, configurable in the UI. Filter changes use transactional barriers per partition. See [STREAMING.md](STREAMING.md) for semantics and limitations and [VALIDATION.md](VALIDATION.md) for measured results.

```sh
npm run test:isolation  # stops the engine, ingests data and checks recovery
npm run test:sustained  # tries 300k events/s for 15 s and reports the real rate
```

This environment still has one broker and one MiniCluster in a single JVM. Local parallelism does not certify production capacity at 300k events/s.

The streaming bar also shows incoming/read rates, estimated backlog and the delay of the last read. In **Limites da sessão** (session limits), the key budget protects aggregations before new groups are forwarded to Flink. Details, semantics and limitations are in [STREAMING.md](STREAMING.md).
