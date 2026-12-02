# 05-spa-router: SPA with client-side routing

## Objective
Check page views per route and soft navigations in a SPA (the case of React
Router, Vue Router, Next.js with client-side navigation).

## Injected behavior
`site/index.html`: minimal router with `history.pushState` + `popstate`
(the same mechanism as React Router; React was not used to avoid depending on
a CDN). Routes `/`, `/produtos`, `/produtos/42`, `/carrinho`. The server returns
the same HTML for any route (SPA fallback).

## Steps
1. 2 visitors: load `/` once, stay 6 s, click Products, Product 42 and Cart
   (6 s on each), then the browser "back" (popstate to `/produtos/42`),
   `stop()`.
2. API: session detail (urls, navigations, page_views), `/api/rum/pages`,
   `/api/rum/overview`. UI: Pages and the session's Pages tab.

## Expected values
- 1 session per visitor (client-side navigation does not split the session).
- session urls = `/`, `/produtos`, `/produtos/42`, `/carrinho`; navigations ≥ 4;
  exit `/produtos/42`.
- 4 page views per session (one per route), 8 in the overview; Pages with 4
  rows of 2 views.
- Load LCP/FCP/TTFB only on `/`; no SPA route inherits the initial load LCP.

## Actual result
<!-- result -->
Run `05-mw42vmxy` at 2026-11-05 21:49:04 UTC, 77 s, account `indie-rum` (plan starter, replay no).

**Verdict: FAILED** (7 ok, 7 failures, 0 caveats).

| Check | Expected | Got | Result |
| --- | --- | --- | --- |
| one session per visitor (no reload, the session does not split) | 2 | 2 | ok |
| session urls = visited routes | ["/","/produtos","/produtos/42","/carrinho"] | ["/"] | FAIL (`apps/sdk-browser/src/index.ts (no history.pushState hook)`) |
| navigations = 4 routes + back | >= 4 | 1 | FAIL |
| exit url = final route (/produtos/42) | /produtos/42 | /produtos/42 | ok |
| page views: one per route (soft navigation) | ["/","/produtos","/produtos/42","/carrinho"] | ["/produtos/42"] | FAIL |
| load LCP attributed to "/" | / = 84 ms | ["/produtos/42=84"] | FAIL |
| no SPA route inherits the initial load LCP | 0 | ["/produtos/42 LCP 84"] | FAIL |
| Pages: one row per route with views = visitors | ["/=2","/produtos=2","/produtos/42=2","/carrinho=2"] | ["/produtos/42=2"] | FAIL |
| overview: page views = routes × visitors | 8 | 2 | FAIL |
| UI /rum: vitals cards match the API (same window) | ["LCP 124 ms","INP 656 ms","FCP 124 ms","TTFB 2 ms"] | ["LCP","INP","FCP","TTFB"] | ok |
| UI /rum: Pages table shows the app urls | 127.0.0.1:36447 | row present | ok |
| UI /rum: no JavaScript errors or failed API calls | 0 | [] | ok |
| UI /sessions: no JavaScript errors or failed calls | 0 | [] | ok |
| UI /sessions/:id: no JavaScript errors or failed calls | 0 | [] | ok |

Collector responses seen by the browser: `/v1/rum/events 202` × 12, `/v1/rum/sessions/:id/close 200` × 2.

Evidence (cropped screenshots):

- [ui-rum-vitals.png](results/ui-rum-vitals.png)
- [ui-rum-pages.png](results/ui-rum-pages.png)
- [ui-sessions.png](results/ui-sessions.png)
- [ui-session-pages.png](results/ui-session-pages.png)

Full data (oracle, API responses): [results/result.json](results/result.json).
<!-- /result -->

## Analysis
The SDK does not observe `pushState`/`popstate`, and rrweb only emits the Meta
event (which the server uses as a navigation) on the real load and on the
5-minute checkouts. The vitals report uses `location.href` at the moment it is
sent (`vitals.ts:188`): every 15 s and on `stop()`/`pagehide`. Result: SPA
routes do not become page views of their own, and the initial load vitals are
recorded on the route the visitor was on when the report went out. Defect RUM-02.
