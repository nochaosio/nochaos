# 04-slow-interaction: poor INP from a long task on click

## Objective
Measure the INP of a known slow interaction and check the INP p75 when most
interactions are fast.

## Injected behavior
`site/index.html?block=<ms>`: the "Add to cart" button handler runs a busy
loop of `block` ms before updating the screen. INP ≈ block + render.

## Steps
1. 6 visitors, 2 clicks each: 4 with `block=0` and 2 with `block=650`.
2. The oracle measures INP (longest event duration with an `interactionId`,
   valid for fewer than 50 interactions) and `first-input`.
3. API `/api/rum/vitals`, session detail (slow page marker), UI.

## Expected values
INP per visit: ~16, ~16, ~16, ~16, ~656, ~656 ms. Samples 6.
p75 = 16 + 0.75 × (656 − 16) ≈ 496 ms → **needs improvement** (boundary 500).
2 poor visits, no dead click/rage click, marker "slow page INP 0.66 s".

## Actual result
<!-- result -->
Run `04-mw42gck6` at 2026-11-05 21:37:11 UTC, 713 s, account `indie-rum` (plan starter, replay no).

**Verdict: FAILED** (16 ok, 3 failures, 0 caveats).

Login got 429 (rate limit) 21 time(s) and was retried.

| Check | Expected | Got | Result |
| --- | --- | --- | --- |
| oracle: INP ≥ long task (650 ms) | 650..900 | 656 | ok |
| oracle: INP ≥ long task (650 ms) | 650..900 | 656 | ok |
| sessions recorded | 6 | 6 | ok |
| LCP: API p75 = percentile_cont of stored values | 124 | 124 | ok |
| INP: API p75 = percentile_cont of stored values | 656 | 656 | ok |
| FCP: API p75 = percentile_cont of stored values | 124 | 124 | ok |
| TTFB: API p75 = percentile_cont of stored values | 2 | 2 | ok |
| INP per slow page: stored ≈ measured (±8 ms) | [16,16,16,16,656,656] | [null,null,null,null,656,656] | ok |
| INP: samples include the fast interactions | 6 | 2 | FAIL (`apps/sdk-browser/src/vitals.ts:141`) |
| INP p75 = percentile_cont of the six interactions | 496 (needs-improvement) | 656 (poor) | FAIL |
| INP rating of the p75 | needs-improvement | poor | FAIL |
| INP: two poor visits | 2 | 2 | ok |
| no dead/rage clicks (each click changed the screen) | 0/0 | 0/0 0/0 0/0 0/0 0/0 0/0 | ok |
| "slow page" marker for poor INP | INP 0.6xs | ["navigation:/","slow_page:INP 0.66s"] | ok |
| UI /rum: vitals cards match the API (same window) | ["LCP 124 ms","INP 656 ms","FCP 124 ms","TTFB 2 ms"] | ["LCP","INP","FCP","TTFB"] | ok |
| UI /rum: Pages table shows the app urls | 127.0.0.1:42047 | row present | ok |
| UI /rum: no JavaScript errors or failed API calls | 0 | [] | ok |
| UI /sessions: no JavaScript errors or failed calls | 0 | [] | ok |
| UI /sessions/:id: no JavaScript errors or failed calls | 0 | [] | ok |

Collector responses seen by the browser: `/v1/rum/events 202` × 8, `/v1/rum/sessions/:id/close 200` × 6.

Evidence (cropped screenshots):

- [ui-rum-vitals.png](results/ui-rum-vitals.png)
- [ui-rum-pages.png](results/ui-rum-pages.png)
- [ui-sessions.png](results/ui-sessions.png)
- [ui-session-pages.png](results/ui-session-pages.png)

Full data (oracle, API responses): [results/result.json](results/result.json).
<!-- /result -->

## Analysis
See FINDINGS RUM-01: the SDK only observes events lasting ≥ 40 ms and does not
use `first-input`; visits with fast clicks produce no INP sample and the p75 is
computed over the slow interactions only.
