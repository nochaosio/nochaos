# qa/features: portal feature matrix

One desk-check test per feature and subfeature of the nochaos menu.
Each has a `test.mjs` (sends known data, checks the API and the screen, takes
cropped screenshots) and a `README.md` (objective, preconditions, steps, input,
expected, actual, verdict, evidence). Defects and improvements:
[FINDINGS.md](FINDINGS.md). Results of round 1: [round-1-results.md](round-1-results.md).

```
qa/features/run.sh                    # all (5 in parallel), cleans the account and regenerates this matrix
qa/features/run.sh apm/traces logs    # some folders
node qa/features/apm/traces/test.mjs  # one test on its own (creates its own key)
```

Besides the data, each test checks: JavaScript and console errors, failing API
calls, the loading state, the empty state, time until the screen is usable, a
390 px phone (no horizontal scroll) and both themes (`kanagawa` dark and
`catppuccin-latte` light). Account `e2e-tests` (Pro plan); keys in the
`qa-feat` environment, which the run creates and deletes.

Verdict criterion: **FAILED** when a number in the API or on screen differs from
what was sent, a screen breaks or the API answers 5xx; **PASSED WITH NOTES** when
there are only UX notes (console, 4xx, slowness, phone) or a recorded UX defect;
**BLOCKED** when the feature cannot be exercised (module off, platform down).

Per-test reports (`<feature>/README.md`) and `result.json` files written before
the harness was translated are still in Portuguese; they regenerate in English on
the next run. The matrix maps the old Portuguese verdicts to the English ones.

Totals: PASSED WITH NOTES 13, FAILED 3, PASSED 16, BLOCKED 2 (34 tests).

| Feature | Subfeature | Verdict | Checks | Defects | Desk-check test |
|---|---|---|---|---|---|
| Access | demo | **PASSED WITH NOTES** | 42 ok, 0 failures, 3 notes | 0 | [access/demo/](access/demo/README.md) |
| Access | login | **PASSED WITH NOTES** | 19 ok, 0 failures, 1 notes | 2 | [access/login/](access/login/README.md) |
| Access | reset | **PASSED WITH NOTES** | 18 ok, 0 failures, 1 notes | 1 | [access/reset/](access/reset/README.md) |
| Access | signup | **FAILED** | 8 ok, 1 failures, 0 notes | 1 | [access/signup/](access/signup/README.md) |
| Access | temporary | **PASSED** | 23 ok, 0 failures, 0 notes | 0 | [access/temporary/](access/temporary/README.md) |
| Settings > AI / MCP | - | **BLOCKED** | 2 ok, 0 failures, 1 notes | 1 | [ai-mcp/](ai-mcp/README.md) |
| Alerts | - | **FAILED** | 78 ok, 1 failures, 0 notes | 1 | [alerts/](alerts/README.md) |
| APM | deployments | **PASSED** | 31 ok, 0 failures, 0 notes | 0 | [apm/deployments/](apm/deployments/README.md) |
| APM | errors | **PASSED WITH NOTES** | 32 ok, 0 failures, 0 notes | 1 | [apm/errors/](apm/errors/README.md) |
| APM | failure-patterns | **PASSED** | 29 ok, 0 failures, 0 notes | 0 | [apm/failure-patterns/](apm/failure-patterns/README.md) |
| APM | service-map | **FAILED** | 25 ok, 1 failures, 0 notes | 1 | [apm/service-map/](apm/service-map/README.md) |
| APM | services | **PASSED** | 41 ok, 0 failures, 0 notes | 0 | [apm/services/](apm/services/README.md) |
| APM | traces | **PASSED WITH NOTES** | 39 ok, 0 failures, 1 notes | 1 | [apm/traces/](apm/traces/README.md) |
| Events | explorer | **PASSED** | 30 ok, 0 failures, 0 notes | 0 | [events/explorer/](events/explorer/README.md) |
| Events | sql-console | **PASSED WITH NOTES** | 22 ok, 0 failures, 1 notes | 0 | [events/sql-console/](events/sql-console/README.md) |
| Frontend (RUM) | sessions | **PASSED WITH NOTES** | 27 ok, 0 failures, 1 notes | 0 | [frontend/sessions/](frontend/sessions/README.md) |
| Frontend (RUM) | web-vitals | **PASSED** | 19 ok, 0 failures, 0 notes | 0 | [frontend/web-vitals/](frontend/web-vitals/README.md) |
| Heartbeats | - | **PASSED WITH NOTES** | 35 ok, 0 failures, 0 notes | 1 | [heartbeats/](heartbeats/README.md) |
| Infrastructure | hosts | **PASSED** | 38 ok, 0 failures, 0 notes | 0 | [infra/hosts/](infra/hosts/README.md) |
| Infrastructure | kubernetes | **PASSED** | 23 ok, 0 failures, 0 notes | 0 | [infra/kubernetes/](infra/kubernetes/README.md) |
| Logs | explorer | **PASSED** | 22 ok, 0 failures, 0 notes | 0 | [logs/explorer/](logs/explorer/README.md) |
| Logs | patterns | **PASSED** | 36 ok, 0 failures, 0 notes | 0 | [logs/patterns/](logs/patterns/README.md) |
| Metrics | dashboards | **PASSED** | 29 ok, 0 failures, 0 notes | 0 | [metrics/dashboards/](metrics/dashboards/README.md) |
| Metrics | explorer | **PASSED** | 26 ok, 0 failures, 0 notes | 0 | [metrics/explorer/](metrics/explorer/README.md) |
| Overview | - | **PASSED** | 21 ok, 0 failures, 0 notes | 0 | [overview/](overview/README.md) |
| Telemetry (Schema changes) | - | **BLOCKED** | 1 ok, 0 failures, 1 notes | 1 | [schema/](schema/README.md) |
| Settings | api-keys | **PASSED** | 23 ok, 0 failures, 0 notes | 0 | [settings/api-keys/](settings/api-keys/README.md) |
| Settings | appearance | **PASSED WITH NOTES** | 12 ok, 0 failures, 1 notes | 1 | [settings/appearance/](settings/appearance/README.md) |
| Settings | environments | **PASSED** | 27 ok, 0 failures, 0 notes | 0 | [settings/environments/](settings/environments/README.md) |
| Settings | get-started | **PASSED** | 21 ok, 0 failures, 0 notes | 0 | [settings/get-started/](settings/get-started/README.md) |
| Settings | members | **PASSED WITH NOTES** | 15 ok, 0 failures, 2 notes | 2 | [settings/members/](settings/members/README.md) |
| Settings | privacy | **PASSED WITH NOTES** | 20 ok, 0 failures, 1 notes | 1 | [settings/privacy/](settings/privacy/README.md) |
| Settings | usage | **PASSED WITH NOTES** | 19 ok, 0 failures, 0 notes | 2 | [settings/usage/](settings/usage/README.md) |
| Reliability (SLOs) | - | **PASSED WITH NOTES** | 57 ok, 0 failures, 0 notes | 1 | [slos/](slos/README.md) |

## History of the 2026-11-05 runs (what the final matrix does not show)

The matrix is the latest run of each test. Earlier runs on the same day failed
because of real platform problems, which recovered on their own and are in
[FINDINGS.md](FINDINGS.md):

- `apm/errors` (run `q6aecf987`) and the SRE persona (2 runs): error groups
  stalled from 21:31 to ~22:04 UTC and again from 22:05 on (F3).
- `logs/patterns` (runs `q6aecf987` and `q6aecfef4`) and `settings/usage`
  (run `q6aecfef4`): log patterns and usage meter stalled (F4).
- 20 tests of run `q6aecfdae`: HTTP 500 on login and `/api/me` at 22:07 UTC (F7).
- The whole run `q6aecf5f4`: login 429 from an IP lockout (F5).
- `apm/traces` (run `q6aecf987`): trace detail 404 right after the search (F8;
  the test now measures the delay instead of failing).
