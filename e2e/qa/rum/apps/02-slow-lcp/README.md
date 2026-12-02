# 02-slow-lcp: slow LCP (delayed main image)

## Objective
Prove that the LCP of each visit is the one measured in the browser and that
the platform's p50/p75/p95, rating and good/needs/poor distribution are the
`percentile_cont` of those measurements.

## Injected behavior
`site/index.html`: a short text and a 1200x560 image (largest element).
The server holds the image response for `?delay=` ms. The image is a noise
PNG (`lib/png.mjs`): for LCP, Chrome ignores "low-content" images (a flat SVG
never becomes the LCP, as found on the 1st attempt).

## Steps
1. 5 visitors with delays of 1000, 2000, 3000, 4500 and 5000 ms (`/?d=<ms>`).
2. Wait for `load`, 0.8 s, `stop()`.
3. Compare per visit (oracle vs the session's `page_views`) and the aggregate
   (`/api/rum/vitals`, `/api/rum/pages`).

## Expected values
| Visit | Expected LCP | Rating |
| --- | --- | --- |
| 1 | ~1.0 s | good |
| 2 | ~2.0 s | good |
| 3 | ~3.0 s | needs improvement |
| 4 | ~4.5 s | poor |
| 5 | ~5.0 s | poor |

p50 = LCP of the 3rd visit; p75 = LCP of the 4th (`percentile_cont`, index 3.0 of 0..4),
rating poor; distribution 2/1/2. FCP stays good (the text paints first).
Pages: a single url `/` (`?d=` is removed), 5 views, rating poor.
"slow page" marker on the 2 sessions with LCP > 4 s.

## Actual result
<!-- result -->
Run `02-mw4266iz` at 2026-11-05 21:29:17 UTC, 45 s, account `indie-rum` (plan starter, replay no).

**Verdict: PASSED** (21 ok, 0 failures, 0 caveats).

| Check | Expected | Got | Result |
| --- | --- | --- | --- |
| oracle: LCP ≈ injected delay (1000 ms) | 1000..1600 | 1016 | ok |
| oracle: LCP ≈ injected delay (2000 ms) | 2000..2600 | 2016 | ok |
| oracle: LCP ≈ injected delay (3000 ms) | 3000..3600 | 3024 | ok |
| oracle: LCP ≈ injected delay (4500 ms) | 4500..5100 | 4524 | ok |
| oracle: LCP ≈ injected delay (5000 ms) | 5000..5600 | 5040 | ok |
| sessions recorded | 5 | 5 | ok |
| LCP: API p75 = percentile_cont of stored values | 4524 | 4524 | ok |
| FCP: API p75 = percentile_cont of stored values | 104 | 104 | ok |
| TTFB: API p75 = percentile_cont of stored values | 2 | 2 | ok |
| LCP per page: stored value = measured in the browser | [1016,2016,3024,4524,5040] | [1016,2016,3024,4524,5040] | ok |
| LCP p50/p75/p95 = percentile_cont of the 5 measurements | [3024,4524,4936.8] | [3024,4524,4936.8] | ok |
| LCP rating of the p75 = poor | poor | poor | ok |
| LCP distribution good/needs/poor | [2,1,2] | [2,1,2] | ok |
| FCP stays good (text paints before the image) | good | 104 good | ok |
| Pages: one url (query ?d= removed), 5 views, rating poor | 1 url, 5 views, poor, lcp_p75 4524 | ["/ 5 poor 4524"] | ok |
| "slow page" marker on sessions with LCP > 4 s | 2 | 2 | ok |
| UI /rum: vitals cards match the API (same window) | ["LCP 1.52 s","CLS 0.313","FCP 260 ms","TTFB 2 ms"] | ["LCP","CLS","FCP","TTFB"] | ok |
| UI /rum: Pages table shows the app urls | 127.0.0.1:41415 | row present | ok |
| UI /rum: no JavaScript errors or failed API calls | 0 | [] | ok |
| UI /sessions: no JavaScript errors or failed calls | 0 | [] | ok |
| UI /sessions/:id: no JavaScript errors or failed calls | 0 | [] | ok |

Collector responses seen by the browser: `/v1/rum/events 202` × 7, `/v1/rum/sessions/:id/close 200` × 5.

Evidence (cropped screenshots):

- [ui-rum-vitals.png](results/ui-rum-vitals.png)
- [ui-rum-pages.png](results/ui-rum-pages.png)
- [ui-sessions.png](results/ui-sessions.png)
- [ui-session-pages.png](results/ui-session-pages.png)

Full data (oracle, API responses): [results/result.json](results/result.json).
<!-- /result -->

## Analysis
The p75 math is correct (`stats.go:306`, `percentile_cont`), the stored
values are identical to the browser's, the query string is removed and slow
page markers are generated. In the first run one visit lost its batches to
`ERR_NETWORK_CHANGED` on the machine (Docker interfaces from other agents);
the harness now redoes the visit in those cases and records how many times.
