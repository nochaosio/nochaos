# 08-multi-page-session: one session across several pages

## Objective
Session continuity in full (multi-page) navigation, url grouping, user
identification (before and after the 1st batch), late attributes and
session duration.

## Injected behavior
The server generates 5 real pages (`/`, `/produto/1`, `/produto/2`, `/checkout`,
`/obrigado`). Journey of 6 loads: `/`, `/produto/1?ref=email`, `/produto/2`,
`/produto/1#avaliacoes`, `/checkout`, `/obrigado`.

- Visitor A: `identify({ id: 'cliente-123', email: 'Ana.Silva@Example.com' })`
  on the 2nd page (after the 1st batch, goes through `/v1/rum/identify`) and
  `setAttributes({ plano: 'ouro' })` on the 3rd.
- Visitor B: `identify` right after `init` (goes in the meta of the 1st batch).
- Visitor C: anonymous; in the 1st tab, after the 1st batch, calls
  `setAttributes({ etapa: 'pos-lote' })` without changing page; then opens a 2nd tab.

## Expected values
- A: same session id on all 6 loads; distinct urls = 5, without `?ref` or `#`;
  page_count 5; entry `/`, exit `/obrigado`; navigations 6; duration ≈
  test wall clock (±3 s); user `cliente-123` / `ana.silva@example.com`
  (normalized e-mail); attribute `plano=ouro`; no gaps.
- B: identified as `cliente-456`.
- C: attribute `etapa=pos-lote` on the session of the 1st tab; two sessions (one per tab).
- Overview: 4 sessions, 2 unique users, 12 page views.
- Pages: `/produto/1` with 2 sessions (A and B); counting a revisit in the same
  session as a page view (4 views) is the GA/Datadog behavior (caveat).
- E-mail search and the `user_id` filter find A.

## Actual result
<!-- result -->
Run `08-mw4381fr` at 2026-11-05 21:58:43 UTC, 108 s, account `indie-rum` (plan starter, replay no).

**Verdict: FAILED** (22 ok, 1 failures, 1 caveats).

| Check | Expected | Got | Result |
| --- | --- | --- | --- |
| A: same session id on every page of the tab | 1 | 1 | ok |
| C: new tab = new session (sessionStorage is per tab) | different ids | 4beddd4e / 8804c009 | ok |
| 4 sessions (A, B and the two tabs of C) | 4 | 4 | ok |
| A: distinct urls, no query or fragment | ["/","/produto/1","/produto/2","/checkout","/obrigado"] | ["/","/checkout","/obrigado","/produto/1","/produto/2"] | ok |
| A: page_count = 5 distinct urls | 5 | 5 | ok |
| A: entry / and exit /obrigado | / → /obrigado | / → /obrigado | ok |
| A: navigations = 6 page loads | 6 | 6 | ok |
| A: duration ≈ test wall-clock time (±3 s) | 26811 | 26495 | ok |
| A: identified after the 1st batch (/identify endpoint) | cliente-123 / ana.silva@example.com | {"id":"cliente-123","email":"ana.silva@example.com","name":"Ana Silva","anonymous":false} | ok |
| A: setAttributes() before changing page reaches the session (meta resent on every load) | plano=ouro | {"app":"08-multi-page-session","plano":"ouro","release":"2026.10.3","run":"08-mw4381fr"} | ok |
| C: setAttributes() after the 1st batch, on the same page, reaches the session | etapa=pos-lote | {"app":"08-multi-page-session","release":"2026.10.3","run":"08-mw4381fr"} | FAIL (`apps/sdk-browser/src/index.ts:153 and :186 (attributes only in the meta of the 1st batch of each page)`) |
| A: no batch gaps | false | — | ok |
| B: identified at init (meta of the 1st batch) | cliente-456 | {"id":"cliente-456","email":"bruno@example.com","anonymous":false} | ok |
| overview: 2 unique users, 4 sessions | 2 / 4 | 2 / 4 | ok |
| overview: page views = 5 (A) + 5 (B) + 1 + 1 (C) | 12 | 12 | ok |
| Pages: /produto/1 groups ?ref= and #avaliacoes (views per session) | sessions 2 | views 2 sessions 2 | ok |
| Pages: a revisit in the same session counts as a new page view | 4 | 2 | caveat (`apps/services/internal/db/migrations/016_rum_sessions.sql:95 (PK tenant, session, url)`) |
| free-text search by e-mail finds the session of A | 1 | 1 | ok |
| user_id filter | session of A | 2 | ok |
| UI /rum: vitals cards match the API (same window) | ["LCP 1.96 s","CLS 0.313","INP 656 ms","FCP 252 ms","TTFB 2 ms"] | ["LCP","CLS","INP","FCP","TTFB"] | ok |
| UI /rum: Pages table shows the app urls | 127.0.0.1:43785 | row present | ok |
| UI /rum: no JavaScript errors or failed API calls | 0 | [] | ok |
| UI /sessions: no JavaScript errors or failed calls | 0 | [] | ok |
| UI /sessions/:id: no JavaScript errors or failed calls | 0 | [] | ok |

Collector responses seen by the browser: `/v1/rum/events 202` × 7, `/v1/rum/sessions/:id/close 200` × 3.

Evidence (cropped screenshots):

- [ui-rum-vitals.png](results/ui-rum-vitals.png)
- [ui-rum-pages.png](results/ui-rum-pages.png)
- [ui-sessions.png](results/ui-sessions.png)
- [ui-session-pages.png](results/ui-session-pages.png)
- [ui-session-info.png](results/ui-session-info.png)

Full data (oracle, API responses): [results/result.json](results/result.json).
<!-- /result -->

## Analysis
Each page load creates a new recorder that resends the `meta` (with the
current attributes) in the 1st batch of that page, so `setAttributes()` followed
by navigation works (visitor A). But `setAttributes()` after the 1st batch,
**on the same page** (the SPA case and login without reload), does not reach the session:
attributes only travel in the `meta` (`index.ts:153` and `:186`), RUM-05.
Page views are unique per (session, url) (`016_rum_sessions.sql:95`): a
revisit does not count (M-05). A new tab is a new session (sessionStorage),
acceptable but not documented (M-02). In the 1st run the SDK did not load on
the 1st page of visitor B (`ERR_NETWORK_CHANGED` on the machine); the harness now
redoes the visit when the SDK does not load on some page.
