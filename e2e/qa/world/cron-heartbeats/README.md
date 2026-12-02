# Cron jobs: short-lived processes with traces, logs and a heartbeat

A nightly backup job, the classic SMB cron: a process that starts, works for
a fraction of a second, pings its heartbeat when it succeeds and exits.
Python with `opentelemetry-instrument` (flushes on exit); each run is its own
container (`docker compose run`).

| Part | What it does |
| --- | --- |
| `setup.mjs` | creates a heartbeat (window 60 s) through `/api/alerts` and prints its ping URL; deletes it at the end |
| `job.py` | root span `backup run` (`job.run` = N) with children `dump database` and `upload to bucket`; one log line; on success POSTs the ping (explicit User-Agent, see below) |
| runs | 4 successful runs, then run 5 fails (`bucket unreachable`: error spans, ERROR log, exit 1, no ping) |

## Expected (exact)

| Check | Expected |
| --- | --- |
| traces | 5 (one per process, nothing lost at exit), 3 spans each, `job.run` 1..5 once |
| error filter | 1 trace (run 5) |
| logs | 4 INFO + 1 ERROR, all with `trace_id` |
| heartbeat | last ping from run 4; `ok` after the pings; `firing` 60 s after the last success; history `ok -> firing` |
| default Python User-Agent | a ping with `Python-urllib/3.13` reaches the API (**fails: Cloudflare 403, platform #113**) |

Run: `qa/world/run.sh cron-heartbeats` (about 4 min: the heartbeat window).
