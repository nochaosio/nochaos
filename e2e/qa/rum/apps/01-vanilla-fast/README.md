# 01-vanilla-fast: baseline (light page)

## Objective
Make sure a fast, stable page shows up in Web vitals with all five
indicators good, and that nothing beyond what is expected is counted (errors,
rage clicks). It is the control for the other apps.

## Injected behavior
`site/index.html`: static HTML, no external image, no font, no layout
shift. A "Like" button with a trivial handler.

## Preconditions
Account `indie-rum` (Starter, RUM without replay), API key created by the run
in the `web` environment and revoked at the end. Snippet copied from
`/setup?method=browser` with `attributes: { run, app }` added.

## Steps
1. Serve the app on `127.0.0.1:<port>` (`run.mjs`).
2. 5 Chromium visitors (common desktop Chrome UA): open `/`, wait 1.2 s,
   click "Like" twice, `recorder.stop()`.
3. An oracle in the browser (PerformanceObserver with Google's web-vitals
   definitions) measures LCP, CLS, INP, FCP and TTFB for each visit.
4. API: `/api/sessions`, `/api/sessions/:id`, `/api/rum/overview`,
   `/api/rum/vitals` filtered by `attr.run`.
5. UI: `/rum` (cards and Pages table), `/sessions?attr.run=`, the session's Pages tab.

## Expected values
| Metric | Samples | Expected p75 | Rating |
| --- | --- | --- | --- |
| LCP | 5 | ~100 ms (the oracle measures each visit) | good |
| FCP | 5 | ~100 ms | good |
| TTFB | 5 | ~2 ms (localhost) | good |
| CLS | 5 | 0.000 | good |
| INP | 5 | ~16 ms (trivial click) | good |

Sessions: 5 closed, page views 5, 0 errors, 0 rage clicks.

## Actual result
<!-- result -->
Run `01-mw41o9xi` at 2026-11-05 21:15:21 UTC, 46 s, account `indie-rum` (plan starter, replay no).

**Verdict: FAILED** (15 ok, 2 failures, 0 caveats).

| Check | Expected | Got | Result |
| --- | --- | --- | --- |
| sessions: one per visitor, closed | 5 closed | 5 closed,closed,closed,closed,closed | ok |
| sessions: ids match the SDK ones | 5 | 5 | ok |
| overview: sessions and page views | 5/5 | 5/5 | ok |
| overview: no errors or rage clicks | 0/0 | 0/0 | ok |
| LCP: API p75 = percentile_cont of stored values | 100 | 100 | ok |
| FCP: API p75 = percentile_cont of stored values | 100 | 100 | ok |
| TTFB: API p75 = percentile_cont of stored values | 2 | 2 | ok |
| LCP: 5 samples, p75 and rating | 5 samples, p75 100, good | 5 samples, p75 100, good | ok |
| FCP: 5 samples, p75 and rating | 5 samples, p75 100, good | 5 samples, p75 100, good | ok |
| TTFB: 5 samples, p75 and rating | 5 samples, p75 2, good | 5 samples, p75 2, good | ok |
| CLS: page without shift counts as a 0 sample (good) | 5 samples, p75 0.000 | metric missing (SDK only reports CLS > 0) | FAIL (`apps/sdk-browser/src/vitals.ts:128`) |
| INP: fast click produces a sample (good) | 5 samples, p75 16 ms | metric missing (SDK ignores interactions < 40 ms) | FAIL (`apps/sdk-browser/src/vitals.ts:141`) |
| UI /rum: vitals cards match the API (same window) | ["LCP 100 ms","FCP 100 ms","TTFB 2 ms"] | ["LCP","FCP","TTFB"] | ok |
| UI /rum: Pages table shows the app urls | 127.0.0.1:34869 | row present | ok |
| UI /rum: no JavaScript errors or failed API calls | 0 | [] | ok |
| UI /sessions: no JavaScript errors or failed calls | 0 | [] | ok |
| UI /sessions/:id: no JavaScript errors or failed calls | 0 | [] | ok |

Collector responses seen by the browser: `/v1/rum/events 200` × 5, `/v1/rum/events 202` × 5, `/v1/rum/sessions/:id/close 200` × 10.

Evidence (cropped screenshots):

- [ui-rum-vitals.png](results/ui-rum-vitals.png)
- [ui-rum-pages.png](results/ui-rum-pages.png)
- [ui-sessions.png](results/ui-sessions.png)
- [ui-session-pages.png](results/ui-session-pages.png)

Full data (oracle, API responses): [results/result.json](results/result.json).
<!-- /result -->

## Analysis
LCP, FCP and TTFB match the oracle exactly. **CLS and INP do not show up**:
the SDK only records CLS when there was some shift (`vitals.ts:134`) and only
observes events of 40 ms or more (`vitals.ts:34`), without `first-input`. A
perfect page ends up with no CLS or INP card, and in apps 03 and 04 this skews
the p75 (see FINDINGS RUM-01). The Load column of the Pages table stays empty
(`—`): the SDK reads Navigation Timing when the script runs, before `load`
(`vitals.ts:73`), so `load_ms` is always 0 and discarded (RUM-07).
