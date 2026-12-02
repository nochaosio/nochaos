# 12-high-volume: many concurrent sessions

## Objective
Exact counts with many sessions at the same time, p50/p75/p95 over a large known
distribution, pagination, sorting, time ranges and how the collector
reacts (codes, latency, time until visible).

## Injected behavior
N = 120 visitors (variable `VISITORS`), 20 concurrent, each in an isolated
Chromium context (its own session) spread over 4 browsers. The main
image of visitor i arrives with a `(i × 25) mod 3000` ms delay: LCP from
~0 to ~3 s, a known distribution.

## Expected values
- Collector: only 2xx, p95 latency < 1 s (measured in the browser, includes the queue of
  20 Chromium on the same machine: a caveat, not a defect).
- List: all N sessions in cursor pages of 50, without duplicates;
  `total` = N; `sort=duration` descending and `order=asc` ascending.
- Overview: N sessions, N page views; series sums to N; `range=15m` the same;
  previous window empty; `range=90d` → 400; `range=30d` above the sessions
  retention (7 d) should be rejected (caveat).
- LCP: N samples, p50/p75/p95 = oracle `percentile_cont` (±1 ms),
  good/needs/poor equal.
- UI: "Load more" loads the next page.

## Actual result
<!-- result -->
Run `12-mw43ihwn` at 2026-11-05 22:06:51 UTC, 87 s, account `indie-rum` (plan starter, replay no).

**Verdict: PASSED WITH NOTES** (23 ok, 0 failures, 1 caveats).

| Check | Expected | Got | Result |
| --- | --- | --- | --- |
| collector: no 4xx/5xx under load (0 = machine network) | only 2xx | {"200":120,"202":120} | ok |
| collector: p95 latency < 1 s (seen from the browser) | < 1000 ms | p50 133 p95 415 p99 604 ms | ok |
| sessions that never arrived (machine network) | <= 5 % | 0 of 120 | ok |
| list: all 120 sessions, pagination 50 per page without duplicates | 120, 0 dup | 120, 0 dup in 3 pages | ok |
| list total = sessions of the run | 120 | 120 | ok |
| sort by duration descending | non-increasing | [3631,3609,3592,3569,3544] | ok |
| order=asc reverses the sort | non-decreasing | [713,713,714,714,714] | ok |
| overview: exact sessions and page views | 120 / 120 | 120 / 120 | ok |
| LCP: API p75 = percentile_cont of stored values | 2248 | 2248 | ok |
| FCP: API p75 = percentile_cont of stored values | 240 | 240 | ok |
| TTFB: API p75 = percentile_cont of stored values | 2.25 | 2.25 | ok |
| LCP p50/p75/p95 over 120 samples = oracle percentile_cont | {"n":120,"p50":1528,"p75":2248,"p95":2857} | {"n":120,"p50":1528,"p75":2248,"p95":2857} | ok |
| LCP good/needs/poor | [99,21,0] | [99,21,0] | ok |
| overview series sums to the total | 120 | 120 | ok |
| range=15m: same count (recent run) | 120 | 120 | ok |
| previous (previous window) empty for this run | 0 | 0 | ok |
| range outside the list is rejected (400) | 400 | 400 range must be one of 15m, 1h, 6h, 24h, 3d, 7d, 15d, 30d | ok |
| range=30d above the plan session retention (7 days) is rejected or capped | 400 (sessions retention = 7 d) | 200  | caveat (`apps/services/internal/api/telemetry_red.go:66 (uses the metrics retention, 30 d)`) |
| UI /rum: vitals cards match the API (same window) | ["LCP 2.19 s","CLS 0.313","INP 84 ms","FCP 240 ms","TTFB 2 ms"] | ["LCP","CLS","INP","FCP","TTFB"] | ok |
| UI /rum: Pages table shows the app urls | 127.0.0.1:38247 | row present | ok |
| UI /rum: no JavaScript errors or failed API calls | 0 | [] | ok |
| UI /sessions: no JavaScript errors or failed calls | 0 | [] | ok |
| UI /sessions/:id: no JavaScript errors or failed calls | 0 | [] | ok |
| UI: "Load more" loads the next page | more rows | 25 → 50 | ok |

Collector responses seen by the browser: `/v1/rum/events 202` × 120, `/v1/rum/sessions/:id/close 200` × 120.

Evidence (cropped screenshots):

- [ui-rum-vitals.png](results/ui-rum-vitals.png)
- [ui-rum-pages.png](results/ui-rum-pages.png)
- [ui-sessions.png](results/ui-sessions.png)
- [ui-session-pages.png](results/ui-session-pages.png)
- [ui-sessions-title.png](results/ui-sessions-title.png)

Full data (oracle, API responses): [results/result.json](results/result.json).
<!-- /result -->
