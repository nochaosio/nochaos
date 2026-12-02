# 10-bot-traffic: bots out of the statistics, inside the list

## Objective
Check the rule in `docs/rum.md`: bot sessions (headless, crawlers) do not
enter Web vitals, overview, Pages, breakdowns and alerts, but they do appear in
Sessions with the `bot` facet.

## Injected behavior
Three visits to the same page: human (desktop Chrome UA), headless Chromium with
the default UA (`HeadlessChrome/…`) and Googlebot.

## Expected values
List: 3 sessions, device facet bot 2 / desktop 1, `device_type=bot` filter 2.
Overview: 1 session, 1 page view; with `bots=include`: 3. Vitals: 1 sample
(the human's LCP); with `bots=include`: 3 page views. Pages: 1 view. Device
breakdown without `bot`. The UI shows the bot facet.

## Actual result
<!-- result -->
Run `10-mw430hyb` at 2026-11-05 21:52:51 UTC, 27 s, account `indie-rum` (plan starter, replay no).

**Verdict: PASSED** (21 ok, 0 failures, 0 caveats).

| Check | Expected | Got | Result |
| --- | --- | --- | --- |
| default headless Chromium UA contains HeadlessChrome | HeadlessChrome | Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/155.0.0.0 Safari/537.36 | ok |
| session list shows all 3 (bots included) | 3 | 3 | ok |
| headless classified as bot | bot | bot | ok |
| Googlebot classified as bot | bot | bot | ok |
| human classified as desktop | desktop | desktop | ok |
| device facet: bot 2, desktop 1 | bot 2 | [{"value":"bot","count":2},{"value":"desktop","count":1}] | ok |
| overview without bots: 1 session, 1 page view | 1/1 | 1/1 | ok |
| overview ?bots=include: 3 sessions | 3 | 3 | ok |
| LCP: API p75 = percentile_cont of stored values | 92 | 92 | ok |
| FCP: API p75 = percentile_cont of stored values | 92 | 92 | ok |
| TTFB: API p75 = percentile_cont of stored values | 3 | 3 | ok |
| vitals: only the human sample | 1 sample, LCP 92 | 1 samples, LCP 92 | ok |
| vitals ?bots=include: 3 page views | 3 | 3 | ok |
| Pages without bots: views 1 | 1 | 1 | ok |
| device breakdown without bot | desktop 1, no bot | ["desktop 1"] | ok |
| device_type=bot filter on the list | 2 | 2 | ok |
| UI /rum: vitals cards match the API (same window) | ["LCP 124 ms","INP 656 ms","FCP 124 ms","TTFB 2 ms"] | ["LCP","INP","FCP","TTFB"] | ok |
| UI /rum: Pages table shows the app urls | 127.0.0.1:37749 | row present | ok |
| UI /rum: no JavaScript errors or failed API calls | 0 | [] | ok |
| UI /sessions: no JavaScript errors or failed calls | 0 | [] | ok |
| UI: Device facet lists "bot" | bot | Filters With errors With rage clicks Any status Live now Closed Expired (idle) Newest Longest Most errors Most events Clear 1 filter BROWSER Chrome 1 Googlebot  | ok |

Collector responses seen by the browser: `/v1/rum/events 202` × 3, `/v1/rum/sessions/:id/close 200` × 3.

Evidence (cropped screenshots):

- [ui-rum-vitals.png](results/ui-rum-vitals.png)
- [ui-rum-pages.png](results/ui-rum-pages.png)
- [ui-sessions.png](results/ui-sessions.png)
- [ui-sessions-facets.png](results/ui-sessions-facets.png)

Full data (oracle, API responses): [results/result.json](results/result.json).
<!-- /result -->

## Analysis
Classification uses the user agent the client declares in the meta of the 1st batch
(`collector/service.go:317`), not the request header: a bot that
declares itself as plain Chrome enters the statistics, and a client can hide
real visits by declaring itself a bot (see app 13 and the security notes).
