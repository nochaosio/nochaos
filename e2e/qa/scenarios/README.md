# qa/scenarios: individual scenarios per menu item

Each portal menu item has several scenarios, one per folder
(`<area>/<item>/<NN-name>/`), each with a `test.mjs` and a desk-test
`README.md` (goal, preconditions, steps, input, expected, actual, verdict,
screenshots). A scenario runs alone, in its own process, with its own data
(names carry the RUN_ID) and does what a manual tester does: opens the page,
clicks, types, checks what changed on screen and in the URL, and cross-checks
with the API.

It complements `qa/features/` (one view per page: data, themes, phone, timings).
Defects found: [FINDINGS.md](FINDINGS.md).

The scenarios and this catalog are in English. Per-scenario reports written
before the switch still show Portuguese titles and checks; reports regenerate
in English on the next run.

```
qa/scenarios/run.sh                      # all (3 in parallel), cleans up the account and regenerates this catalog
qa/scenarios/run.sh apm/traces           # the scenarios of one item
qa/scenarios/run.sh apm/traces/03        # one scenario
node qa/scenarios/apm/traces/03-*/test.mjs   # directly (creates its own key in the qa-scn environment)
```

Account `e2e-tests` (Pro plan), keys in the `qa-scn` environment (created and
deleted by the run). Verdict criteria are the same as in qa/features: **FAILED**
when a number differs from what was sent, the page breaks or the API answers 5xx;
**PASSED WITH NOTES** with UX notes or a recorded UX defect; **BLOCKED** when the
module is turned off for the account.

Totals: PASSED 105, PASSED WITH NOTES 11, BLOCKED 7 (123 scenarios in 34 menu items).

### AI > Agent runs

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [agent run listed with its steps](ai/agent-runs/01-run-with-steps/README.md) | **PASSED** | 22 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:42 |
| 02 | [tool loop detected](ai/agent-runs/02-tool-loop/README.md) | **PASSED WITH NOTES** | 15 ok, 0 failed, 1 notes | 0 | 2026-12-03 03:42 |
| 03 | [runaway run flagged](ai/agent-runs/03-runaway-run/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:42 |

### AI > LLM overview

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [cost and tokens per model match the spans sent](ai/llm-overview/01-cost-and-tokens-per-model/README.md) | **PASSED** | 17 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:42 |
| 02 | [filter by model by clicking the Models table](ai/llm-overview/02-filter-by-model-in-table/README.md) | **PASSED** | 20 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:42 |
| 03 | [filter by service from the Services table](ai/llm-overview/03-filter-by-service-and-clear/README.md) | **PASSED** | 21 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:42 |
| 04 | [unpriced model warns, and a filter with no data shows the empty state](ai/llm-overview/04-unpriced-model-and-empty/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:42 |

### AI > Prices and budget

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [custom model price recalculates the cost](ai/prices/01-custom-price-recalculates-cost/README.md) | **PASSED** | 27 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:42 |
| 02 | [override a list price and restore the default](ai/prices/02-override-and-restore-list-price/README.md) | **PASSED** | 33 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:42 |
| 03 | [exceeded monthly budget shows in the overview](ai/prices/03-budget-exceeded/README.md) | **PASSED** | 24 ok, 0 failed, 0 notes | 0 | 2026-12-03 04:00 |
| 04 | [form validation and catalog search](ai/prices/04-validate-form-and-search/README.md) | **PASSED** | 31 ok, 0 failed, 0 notes | 0 | 2026-12-03 04:01 |

### Alerts

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [create an APM error rate rule in the editor](alerts/01-create-apm-rule-in-editor/README.md) | **PASSED** | 29 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:42 |
| 02 | [edit the threshold and see the rule recover](alerts/02-edit-threshold-and-recover/README.md) | **PASSED** | 24 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:42 |
| 03 | [filter, silence and delete from the list](alerts/03-silence-filter-and-delete-from-list/README.md) | **PASSED** | 30 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:43 |
| 04 | [switching the rule type in the editor keeps the form valid](alerts/04-switch-type-in-editor/README.md) | **PASSED** | 34 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:44 |

### APM > Deployments

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [a version with more errors becomes a regression](apm/deployments/01-regression-and-verdict-filter/README.md) | **BLOCKED** | 1 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:45 |
| 02 | [the detail compares the previous version with the new one](apm/deployments/02-detail-compares-versions/README.md) | **BLOCKED** | 1 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:45 |
| 03 | [filter by service and by version](apm/deployments/03-filter-by-service-and-version/README.md) | **BLOCKED** | 1 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:45 |

### APM > Errors

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [error groups with the exact count](apm/errors/01-groups-with-exact-count/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:45 |
| 02 | [open a group and see the stack trace](apm/errors/02-open-group-stack-trace/README.md) | **PASSED** | 20 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:45 |
| 03 | [filter groups by service, type and message](apm/errors/03-filter-by-service-and-type/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:45 |

### APM > Failure patterns

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [retry storm detected and filter by type](apm/failure-patterns/01-retry-storm-in-list-and-type-filter/README.md) | **PASSED** | 18 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:45 |
| 02 | [retry storm detail with the numbers](apm/failure-patterns/02-detail-with-retry-numbers/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:45 |
| 03 | [empty states and service filter](apm/failure-patterns/03-empty-states-and-service-filter/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:46 |

### APM > Service map

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [focus a service and see the dependencies as a table](apm/service-map/01-focus-service-and-table/README.md) | **PASSED** | 22 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:46 |
| 02 | [clicking a node opens the service panel](apm/service-map/02-click-node-opens-panel/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:46 |
| 03 | [error edge marked and databases filter](apm/service-map/03-error-edge-and-databases/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:46 |

### APM > Services

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [filter services by name](apm/services/01-filter-services/README.md) | **PASSED** | 17 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:46 |
| 02 | [sort by error rate](apm/services/02-sort-by-error-rate/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:47 |
| 03 | [open a service detail from the list](apm/services/03-open-detail-from-list/README.md) | **PASSED** | 14 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:47 |
| 04 | [service logs by severity and text](apm/services/04-service-logs-by-severity/README.md) | **PASSED** | 21 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:48 |

### APM > Traces

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [search by service, operation and minimum duration](apm/traces/01-search-by-service-operation-duration/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:48 |
| 02 | [filter only traces with errors](apm/traces/02-errors-only-filter/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:48 |
| 03 | [open a trace with an error and see the waterfall and the exception](apm/traces/03-open-trace-waterfall-exception/README.md) | **PASSED WITH NOTES** | 20 ok, 0 failed, 1 notes | 0 | 2026-12-03 03:48 |

### Events > Event explorer

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [events listed and detail](events/explorer/01-events-listed-and-detail/README.md) | **PASSED** | 18 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:48 |
| 02 | [filter by type, status and source](events/explorer/02-filter-by-type-and-status/README.md) | **PASSED** | 26 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:49 |
| 03 | [free-text search](events/explorer/03-free-text-search/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:49 |
| 04 | [SQL console with exact count](events/explorer/04-sql-console-exact-count/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:49 |
| 05 | [invalid SQL and refused write](events/explorer/05-invalid-sql-and-write-refused/README.md) | **PASSED** | 29 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:49 |

### Frontend > Sessions

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [session listed with pages, error and identified visitor](frontend/sessions/01-session-with-pages-and-error/README.md) | **PASSED** | 20 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:49 |
| 02 | [search, filter by error, sort, facet and clear filters](frontend/sessions/02-filters-search-and-clear/README.md) | **PASSED** | 23 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:49 |
| 04 | [missing session, search with no results and empty environment](frontend/sessions/04-missing-session-and-empty/README.md) | **PASSED** | 12 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:49 |

### Frontend > Web vitals

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [LCP p75 per page matches what the browser measured](frontend/web-vitals/01-lcp-p75-per-page/README.md) | **PASSED** | 17 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:49 |
| 02 | [CLS and INP per page match what the browser measured](frontend/web-vitals/02-cls-and-inp-per-page/README.md) | **PASSED** | 14 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:49 |
| 03 | [from the slow page to the sessions that went through it](frontend/web-vitals/03-page-opens-sessions/README.md) | **PASSED** | 21 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:49 |
| 04 | [devices, drill-down to sessions and empty state](frontend/web-vitals/04-devices-and-empty-state/README.md) | **PASSED WITH NOTES** | 17 ok, 0 failed, 1 notes | 1 | 2026-12-03 03:50 |

### Reliability > Heartbeats

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [create a heartbeat from the UI](heartbeats/01-create-from-ui/README.md) | **PASSED** | 17 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:50 |
| 02 | [ping through the URL shown on the card](heartbeats/02-ping-via-shown-url/README.md) | **PASSED** | 17 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:50 |
| 03 | [silence fires and the next ping recovers](heartbeats/03-silence-fires-and-recovers/README.md) | **PASSED** | 18 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:50 |
| 04 | [delete from the UI](heartbeats/04-delete-from-ui/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:50 |

### Infrastructure > Hosts

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [filter hosts by name and by operating system](infrastructure/hosts/01-filter-hosts/README.md) | **PASSED** | 22 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:50 |
| 02 | [status from CPU, memory and disk usage](infrastructure/hosts/02-status-from-usage/README.md) | **PASSED** | 22 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:50 |
| 03 | [open the detail of a host](infrastructure/hosts/03-open-host-detail/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:50 |
| 04 | [headers aligned with the columns](infrastructure/hosts/04-aligned-columns/README.md) | **PASSED** | 38 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:50 |
| 05 | [host that stopped reporting](infrastructure/hosts/05-host-stopped-reporting/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:51 |

### Infrastructure > Kubernetes

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [cluster nodes and pods](infrastructure/kubernetes/01-cluster-nodes-and-pods/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:51 |
| 02 | [choose the cluster](infrastructure/kubernetes/02-cluster-selector/README.md) | **PASSED** | 25 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:51 |
| 03 | [toggle between pods and workloads](infrastructure/kubernetes/03-toggle-pods-and-workloads/README.md) | **PASSED WITH NOTES** | 19 ok, 0 failed, 1 notes | 0 | 2026-12-03 03:51 |
| 04 | [filter by namespace](infrastructure/kubernetes/04-filter-by-namespace/README.md) | **PASSED** | 23 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:51 |

### Logs > Log explorer

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [search by text](logs/explorer/01-search-by-text/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:51 |
| 02 | [filter by severity](logs/explorer/02-filter-by-severity/README.md) | **PASSED** | 22 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:51 |
| 03 | [log with trace_id opens the trace](logs/explorer/03-log-with-trace-opens-trace/README.md) | **PASSED** | 18 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:51 |
| 04 | [embedded explorer and range change](logs/explorer/04-embedded-explorer-and-range/README.md) | **PASSED** | 17 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:51 |
| 05 | [search with no results](logs/explorer/05-search-without-results/README.md) | **PASSED** | 12 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:52 |

### Logs > Log patterns

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [three templates with exact counts](logs/patterns/01-three-templates-with-counts/README.md) | **PASSED** | 17 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:52 |
| 02 | [filter by severity](logs/patterns/02-filter-by-severity/README.md) | **PASSED** | 23 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:52 |
| 03 | [open a pattern and go to the Log explorer](logs/patterns/03-open-pattern-and-go-to-explorer/README.md) | **PASSED** | 23 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:52 |
| 04 | [sort and NEW/SURGE markers](logs/patterns/04-sort-and-markers/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:52 |
| 05 | [filter by service and search with no results](logs/patterns/05-filter-without-results/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:53 |

### Dashboards > Dashboards

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [list of provisioned dashboards](metrics/dashboards/01-dashboard-list/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:53 |
| 02 | [open RED and pick the service (phone)](metrics/dashboards/02-open-service-red-on-phone/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:53 |
| 03 | [service RED on desktop](metrics/dashboards/03-service-red-on-desktop/README.md) | **PASSED** | 13 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:53 |
| 04 | [change the dashboard range](metrics/dashboards/04-change-dashboard-range/README.md) | **PASSED** | 12 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:53 |

### Metrics > Metrics explorer

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [query a metric by name](metrics/explorer/01-query-metric-by-name/README.md) | **PASSED** | 14 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:53 |
| 02 | [filter by label](metrics/explorer/02-filter-by-label/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:54 |
| 03 | [sum by label](metrics/explorer/03-sum-by-label/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:54 |
| 04 | [unit in the name and autocomplete](metrics/explorer/04-unit-and-autocomplete/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:54 |
| 05 | [embedded explorer and range change](metrics/explorer/05-embedded-explorer-and-range/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:54 |

### Overview

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [KPIs reflect the sent traffic](overview/01-kpis-reflect-traffic/README.md) | **PASSED** | 13 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:54 |
| 02 | [critical service in service health](overview/02-critical-service-in-service-health/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:54 |
| 03 | [firing alert shows up in the health strip](overview/03-firing-alert-in-health-strip/README.md) | **PASSED** | 17 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:54 |
| 04 | [environment and period filters](overview/04-environment-and-period-filters/README.md) | **PASSED** | 20 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:55 |

### Reliability > SLOs

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [create an availability SLO from the UI](reliability/slos/01-create-availability-slo-from-ui/README.md) | **PASSED** | 23 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:56 |
| 02 | [latency SLO numbers](reliability/slos/02-latency-slo-numbers/README.md) | **PASSED** | 14 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:56 |
| 03 | [filter the list by text and by state](reliability/slos/03-list-filter-by-text-and-state/README.md) | **PASSED** | 25 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:56 |
| 04 | [edit the objective and delete](reliability/slos/04-edit-objective-and-delete/README.md) | **PASSED** | 23 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:57 |

### Settings > AI / MCP

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [module off, what the page shows](settings/ai-mcp/01-module-off-in-ui/README.md) | **PASSED** | 7 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:57 |
| 02 | [keys API and /mcp refuse with the module off](settings/ai-mcp/02-mcp-api-refused/README.md) | **PASSED** | 1 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:57 |

### Settings > API keys

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [create, use and revoke a key from the UI](settings/api-keys/01-create-use-and-revoke/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:57 |
| 02 | [limit of 3 keys per environment](settings/api-keys/02-three-key-limit/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:57 |
| 03 | [filter the key list by environment](settings/api-keys/03-filter-by-environment/README.md) | **PASSED** | 13 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:57 |

### Settings > Appearance

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [change the theme and keep it](settings/appearance/01-change-theme-and-persist/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:57 |
| 02 | [t keyboard shortcut to switch the theme](settings/appearance/02-t-shortcut/README.md) | **PASSED** | 9 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:57 |

### Settings > Environments

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [create an environment from the UI, use it in the picker and delete it](settings/environments/01-create-from-ui-and-delete/README.md) | **PASSED** | 21 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:57 |
| 02 | [environment name validation](settings/environments/02-name-validation/README.md) | **PASSED** | 14 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:57 |
| 03 | [deleting an environment with an active key is refused](settings/environments/03-delete-with-active-key/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:57 |

### Settings > Get started

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [each method shows the snippet with the account endpoint](settings/get-started/01-snippet-for-each-method/README.md) | **PASSED** | 27 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:58 |
| 02 | [copy the snippet with one click](settings/get-started/02-copy-snippet/README.md) | **PASSED** | 9 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:58 |
| 03 | ["Send test data" produces data that shows up in APM](settings/get-started/03-test-data-arrives/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:58 |

### Settings > Members

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [invite a colleague and revoke the invitation](settings/members/01-invite-and-revoke-invite/README.md) | **PASSED WITH NOTES** | 17 ok, 0 failed, 1 notes | 0 | 2026-12-03 03:58 |
| 02 | [invalid email and repeated invitation](settings/members/02-invalid-email-and-repeated-invite/README.md) | **PASSED** | 18 ok, 0 failed, 0 notes | 0 | 2026-12-03 04:01 |
| 03 | [role change limits](settings/members/03-role-limits/README.md) | **PASSED** | 10 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:58 |

### Settings > Notifications

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [invalid URL explains the error](settings/notifications/01-invalid-url-explains-error/README.md) | **PASSED WITH NOTES** | 23 ok, 0 failed, 1 notes | 0 | 2026-12-03 03:58 |
| 02 | [Slack channel with a failing test is explained](settings/notifications/02-slack-failing-test-explained/README.md) | **PASSED WITH NOTES** | 19 ok, 0 failed, 1 notes | 0 | 2026-12-03 03:58 |
| 03 | [pause, resume and delete a channel](settings/notifications/03-pause-resume-and-delete/README.md) | **PASSED** | 18 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:58 |
| 04 | [generic webhook validates addresses](settings/notifications/04-generic-webhook/README.md) | **PASSED WITH NOTES** | 35 ok, 0 failed, 1 notes | 0 | 2026-12-03 03:58 |

### Settings > Data privacy

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [mask a custom pattern](settings/privacy/01-mask-custom-pattern/README.md) | **PASSED** | 21 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:58 |
| 02 | [groupable hash of a custom pattern](settings/privacy/02-groupable-hash/README.md) | **PASSED** | 20 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:59 |
| 03 | [drop a sensitive attribute](settings/privacy/03-drop-attribute/README.md) | **PASSED** | 18 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:59 |
| 04 | [field validation and unsaved change](settings/privacy/04-validation-and-unsaved-change/README.md) | **PASSED WITH NOTES** | 24 ok, 0 failed, 1 notes | 0 | 2026-12-03 03:59 |

### Reliability > Probe modules

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [list of the built-in modules](synthetics/probe-modules/01-built-in-modules/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:59 |
| 02 | [create a module from the UI](synthetics/probe-modules/02-create-module-from-ui/README.md) | **PASSED** | 23 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:59 |
| 03 | [use a custom module in a probe](synthetics/probe-modules/03-use-module-in-probe/README.md) | **PASSED** | 24 ok, 0 failed, 0 notes | 0 | 2026-12-03 04:02 |
| 04 | [delete a module and reserved name](synthetics/probe-modules/04-delete-module-and-reserved-name/README.md) | **PASSED WITH NOTES** | 17 ok, 0 failed, 1 notes | 0 | 2026-12-03 03:59 |

### Reliability > Probes

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [create an HTTP probe from the UI](synthetics/probes/01-create-http-probe-from-ui/README.md) | **PASSED** | 23 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:59 |
| 02 | [probe for a missing host goes down](synthetics/probes/02-probe-with-missing-host-goes-down/README.md) | **PASSED** | 31 ok, 0 failed, 0 notes | 0 | 2026-12-03 03:59 |
| 03 | [edit the interval of a probe](synthetics/probes/03-edit-interval/README.md) | **PASSED** | 31 ok, 0 failed, 0 notes | 0 | 2026-12-03 04:00 |
| 04 | [pause and delete a probe](synthetics/probes/04-pause-and-delete/README.md) | **PASSED WITH NOTES** | 20 ok, 0 failed, 1 notes | 0 | 2026-12-03 04:00 |
| 05 | [filter the list of probes](synthetics/probes/05-filter-the-list/README.md) | **PASSED** | 18 ok, 0 failed, 0 notes | 0 | 2026-12-03 04:00 |

### Telemetry flow

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [route and menu with the module turned off](telemetry/flow/01-module-off-route-and-menu/README.md) | **BLOCKED** | 7 ok, 0 failed, 0 notes | 0 | 2026-12-03 04:00 |
| 02 | [API and search with the module turned off](telemetry/flow/02-module-off-api-and-search/README.md) | **BLOCKED** | 8 ok, 0 failed, 0 notes | 0 | 2026-12-03 04:00 |

### Settings > Data > Schema changes

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [route and menu with the module turned off](telemetry/schema/01-module-off-route-and-menu/README.md) | **BLOCKED** | 7 ok, 0 failed, 0 notes | 0 | 2026-12-03 04:00 |
| 02 | [API and search with the module turned off](telemetry/schema/02-module-off-api-and-search/README.md) | **BLOCKED** | 9 ok, 0 failed, 0 notes | 0 | 2026-12-03 04:00 |
