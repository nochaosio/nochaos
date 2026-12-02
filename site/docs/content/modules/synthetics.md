---
title: "Synthetic probes"
description: "HTTP, TCP, ICMP and DNS probes run by the platform against the account's endpoints, with reusable probe modules."
order: 17
---

The platform checks the user's endpoints from the outside on a schedule (HTTP, TCP, ICMP, DNS) and shows uptime, response time by phase, failures and TLS certificate expiry. Probe modules say how to check: seven built-in ones and the account's own. An alert rule of kind `probe` can notify on failures, uptime or latency.

## At a glance

| | |
|---|---|
| Module id and flag | `synthetics`, `module.synthetics`, off by default (`offByDefault` in `apps/services/internal/features/features.go`; the manifest has no flag block) |
| Menu | Reliability: Synthetic probes (`/probes`), Probe modules (`/probe-modules`) |
| Portal | `apps/portal/src/pages/Probes.jsx`, `ProbeDetail.jsx`, `ProbeModules.jsx`, `apps/portal/src/components/ProbeParts.jsx`, `apps/portal/src/lib/probes.js` |
| API | 13 routes under `/api/probes` and `/api/probe-modules` |
| Backend code | `apps/services/internal/probes`, `apps/services/internal/api/probes.go`, `probes_routes.go` |
| Processes | `apps/services/cmd/prober` (runs the checks), `apps/services/cmd/api` (CRUD, figures, Test and Run now through the prober), `apps/services/cmd/alerter` (probe alert rules) |
| Background jobs | none in `jobs.go`. In the prober: the claim loop every `TICK` (1 s) and a prune of old results every hour |
| Stream jobs (Flink) | none |
| Storage | PostgreSQL: `probes`, `probe_modules`, `probe_results`. No telemetry store |
| Open-source tools | PostgreSQL |
| Needs modules | none. Probe alert rules need `alerts` |
| Tests | 3 Go test files, 1 portal test file; no dedicated e2e suite (`e2e/suites/ui` opens the probe pages) |

## Write path

```mermaid
flowchart LR
  user["Probes.jsx, ProbeModules.jsx, config as code"] --> api["API probes.go"]
  api --> defs[("probes, probe_modules")]
  defs --> claim["prober Scheduler.Loop: Store.Claim"]
  claim --> flag["Module flag check"]
  flag --> run["Runner.Run through Guard"]
  run --> target["Public target"]
  run --> save["Store.Save"]
  save --> res[("probe_results and probes.last_*")]
```

- `probeCreate` and `probeUpdate` (`internal/api/probes.go`) validate with `Probe.Validate` and the plan limits (`LimitsFor` in `internal/probes/store.go`): as many probes as alert rules (at least 5), minimum interval 30 s or 60 s by plan rank.
- `Scheduler.Loop` (`internal/probes/scheduler.go`) claims due probes every tick with `FOR UPDATE SKIP LOCKED` and moves `next_run_at` one interval ahead, so several prober replicas share the table.
- Checks run on a bounded pool: `WORKERS` (64) in total and `PER_TENANT` (8) per account.
- `Runner.Run` (`run.go`, with `http.go`, `tcp.go`, `icmp.go`, `dns.go`) dials the target. `Guard` (`guard.go`) checks every connection at connect time and refuses private and reserved addresses.
- `Store.Save` writes one `probe_results` row and updates the summary columns of the probe (`last_*`, `failures`, `state_since`) in one transaction.
- `POST /api/probes/{id}/run` asks the prober's internal `POST /run` and stores the result. `POST /api/probes/test` does the same without storing.

## Read path

```mermaid
flowchart LR
  list["Probes.jsx"] --> a1["GET /api/probes"]
  detail["ProbeDetail.jsx"] --> a2["GET /api/probes/{id} and /results"]
  mods["ProbeModules.jsx"] --> a3["GET /api/probe-modules"]
  a1 --> gate["Module gate auth_modules.go"]
  a2 --> gate
  a3 --> gate
  gate --> stats["probes.Store: Summaries, Detail, Results"]
  stats --> pg[("probes, probe_results, probe_modules")]
  alerter["cmd/alerter probe rule"] --> src["Store.Consecutive, Store.Window"]
  src --> pg
```

- `probesList` returns each probe with `Summaries` (`internal/probes/stats.go`): uptime, latency and the strip of recent checks, plus the plan limits.
- `probeGet` returns the probe, its module with secrets redacted, and `Detail` for the range (1h, 6h, 24h, 7d, 30d or start and end): uptime, percentiles, buckets with phase averages and incidents (runs of failed checks).
- `probeResults` returns the newest checks, optionally failures only.
- Probe alert rules read the failure streak (`Consecutive`) and the uptime and p95 of a window (`Window`) from the same tables.
- The API never dials a target. Only `cmd/prober` does.

## Data

- `probe_modules`: `tenant_id`, `name` (unique per tenant), `prober` (http, tcp, icmp, dns), `config` (jsonb). Up to 100 per account. Built-in modules live in code (`internal/probes/module.go`), not in the table.
- `probes`: `target`, `module`, `interval_s` (10 to 86400 in the table check), `timeout_s` (1 to 60), `environment`, `labels` (up to 16), `enabled`, `next_run_at`, and the summary of the newest result.
- `probe_results`: primary key (`probe_id`, `at`), with `success`, `duration_ms`, `status_code`, `error`, `cert_expiry`, `ip`, `location`, `info` (phases and what the prober saw). Deleted after `RETENTION` (default 31 days) by the prober, in batches of 5000.
- Test and Run now share a limit of 30 per minute per account.

## When something is down

- Without `PROBER_URL`, Test and Run now answer 503 with "the prober is not running in this installation". Lists and pages still work from stored results.
- If the prober is not running, no new results are written. A probe alert rule that had data goes to "no data", which probe rules notify by default (`docs/synthetics.md`).
- A probe whose custom module cannot be loaded gets a failed result with the error "module ... is not available".
- A probe over its account's concurrency share is skipped for that run; its schedule has already moved on.
- A check cut short by a prober shutdown is not saved as a failure.
- A probe of an account with the module flag off is skipped. Without `FLAGS_URL` every account's probes run.
- Only accounts in status `provisioning`, `active` or `grace` have their probes claimed.

## Maturity

Score: 4 of 5.

What works: uptime on the page matches the API; deleting a probe removes its alert rules.
What is left:
- `docs/maturity.md` lists no open item for synthetic probes.
- One location only; several locations and private locations are listed as next steps in `docs/synthetics.md`.
- Results live in PostgreSQL with no rollup; `docs/synthetics.md` names an hourly rollup or writing to VictoriaMetrics for a large number of probes.
- No dedicated e2e suite under `e2e/suites`. Seen in code.

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: `internal/probes` imports only platform helper packages, but the handlers are methods of `api.Server`; `probeDelete` calls the alerts code (`deleteWatchingRules`); `internal/alerts` reads probe results through `probes.Store`; the probe limit is derived from the plans table (`max_alert_rules`); the probe alert kind lives in the shared `alert_rules` table.

## Decisions worth knowing

- The module fails closed (off unless a flag turns it on) because it makes the platform send traffic to addresses an account types in (`docs/synthetics.md`, `apps/services/internal/features/features.go`).
- The prober is the only platform service that dials account-typed addresses, so it has a guard checked after name resolution, at connect time, so DNS rebinding does not pass (`apps/services/internal/probes/guard.go`).
- The next run is computed from the schedule, not from now, so the cadence holds; a probe far behind restarts from now (`apps/services/internal/probes/store.go`).
- ICMP uses an unprivileged socket; the pod sets `net.ipv4.ping_group_range` instead of granting `NET_RAW` (`docs/synthetics.md`).
- Secrets of a module (passwords, tokens, proxy credentials) are never returned by the API (`docs/synthetics.md`).
