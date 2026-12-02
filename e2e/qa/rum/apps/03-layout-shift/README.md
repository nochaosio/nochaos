# 03-layout-shift: CLS > 0.25

## Objective
Measure a known layout shift and check that the CLS p75 also takes into
account the visits without shift, as the Chrome UX Report and the web-vitals
library do (CLS 0 is a valid sample).

## Injected behavior
`site/index.html?shift=1`: 800 ms after load, a 400 px banner is inserted
at the top with no reserved space. Viewport 1280x800: impact fraction 1,
distance fraction 400/1280 = 0.3125, **CLS ≈ 0.3125 (poor)**. Without
`?shift=1` the page is stable (CLS 0).

## Steps
1. 6 visitors: 4 stable and 2 with the banner. Each waits 2.5 s and calls `stop()`.
2. The oracle measures CLS with session windows (5 s, 1 s gap).
3. API `/api/rum/vitals` and `/api/rum/pages`; UI `/rum` and the session's Pages tab.

## Expected values
CLS per visit: 0, 0, 0, 0, 0.313, 0.313. Samples 6.
p75 = `percentile_cont([0,0,0,0,0.313,0.313], 0.75)` = 0.2348 → **needs improvement**.
2 poor visits. Pages: `cls_p75` 0.2348, rating needs improvement.

## Actual result
<!-- result -->
Run `03-mw436v5p` at 2026-11-05 21:57:48 UTC, 55 s, account `indie-rum` (plan starter, replay no).

**Verdict: FAILED** (14 ok, 4 failures, 0 caveats).

| Check | Expected | Got | Result |
| --- | --- | --- | --- |
| oracle: banner CLS ≈ 0.3125 | 0.3125 | 0.313 | ok |
| oracle: banner CLS ≈ 0.3125 | 0.3125 | 0.313 | ok |
| sessions recorded | 6 | 6 | ok |
| LCP: API p75 = percentile_cont of stored values | 857 | 857 | ok |
| CLS: API p75 = percentile_cont of stored values | 0.313 | 0.313 | ok |
| FCP: API p75 = percentile_cont of stored values | 333 | 333 | ok |
| TTFB: API p75 = percentile_cont of stored values | 2 | 2 | ok |
| CLS per page (with shift): stored = measured | [0,0,0,0,0.313,0.313] | [null,null,null,null,0.313,0.313] | ok |
| CLS: samples include stable pages (CLS 0) | 6 | 2 | FAIL (`apps/sdk-browser/src/vitals.ts:128`) |
| CLS p75 = percentile_cont including zeros | 0.2348 (needs-improvement) | 0.313 (poor) | FAIL |
| CLS rating of the p75 | needs-improvement | poor | FAIL |
| CLS: sessions with the banner show as poor | 2 | 2 | ok |
| Pages: cls_p75 and rating of the url (worst vital) | 0.2348 needs-improvement | 0.313 poor | FAIL |
| UI /rum: vitals cards match the API (same window) | ["LCP 2.05 s","CLS 0.313","INP 656 ms","FCP 252 ms","TTFB 2 ms"] | ["LCP","CLS","INP","FCP","TTFB"] | ok |
| UI /rum: Pages table shows the app urls | 127.0.0.1:46079 | row present | ok |
| UI /rum: no JavaScript errors or failed API calls | 0 | [] | ok |
| UI /sessions: no JavaScript errors or failed calls | 0 | [] | ok |
| UI /sessions/:id: no JavaScript errors or failed calls | 0 | [] | ok |

Collector responses seen by the browser: `/v1/rum/events 202` × 6, `/v1/rum/sessions/:id/close 200` × 6.

Evidence (cropped screenshots):

- [ui-rum-vitals.png](results/ui-rum-vitals.png)
- [ui-rum-pages.png](results/ui-rum-pages.png)
- [ui-sessions.png](results/ui-sessions.png)
- [ui-session-pages.png](results/ui-session-pages.png)

Full data (oracle, API responses): [results/result.json](results/result.json).
<!-- /result -->

## Analysis
The CLS value of each visit with the banner arrives correctly (0.313). But the
4 stable visits send no CLS (`vitals.ts:134` only records when the value grows
above 0), so the platform computes the p75 over the 2 bad visits only: 0.313
(poor) instead of 0.2348 (needs improvement). Any site with few shifts shows
up as "poor". Defect RUM-01 in FINDINGS.
