# FINDINGS: RUM (Web vitals, Sessions, browser SDK)

Pre-production campaign of 2026-11-05 on https://nochaos.io, account
`indie-rum` (Starter, RUM without replay, tenant `dpled95p`). Each item points
to the app that reproduces it (`apps/NN-*/run.mjs`), the evidence
(`apps/NN-*/results/`) and the suspected location in the `nochaos`
repository (read-only during this campaign; paths relative to its root).

Severity: **High** = wrong number on a main screen, or data lost without the
customer noticing; **Medium** = incomplete or misleading signal, with a
workaround; **Low** = cosmetic or edge case.

## Summary

| ID | Sev. | Defect | App |
| --- | --- | --- | --- |
| RUM-01 | High | CLS and INP only count pages with problems: p75 skewed toward "poor", a good site gets no card | 01, 03, 04 |
| RUM-02 | High | SPA: client routes do not become page views and the final route inherits the load's LCP | 05 |
| RUM-03 | Medium | Exceptions and rejected promises counted twice (errors 8 instead of 5) | 06 |
| RUM-04 | Medium | XMLHttpRequest is not instrumented, only fetch | 07 |
| RUM-05 | Medium | `setAttributes()` after the 1st batch, on the same page, is silently dropped | 08 |
| RUM-06 | Medium | No replay (every plan today): timeline with everything at 00:00, Console and Network tabs empty | 06, 07, ui-sweep |
| RUM-07 | Low | Load column (and DOMContentLoaded) always empty | 01 |
| RUM-08 | Medium | Plan without replay: the SDK records and sends the whole DOM anyway | 11 |
| RUM-09 | Medium | Dates come from the client clock: a session 1 year in the future is accepted; a refused batch leaves a ghost session | 13 |
| RUM-10 | Low | CLS has no cap (CLS 50 accepted and displayed) | 13 |
| RUM-11 | Low | Console labels with JSON quotes | 06 |
| RUM-12 | Low | Network error label loses the host of another origin | 07 |
| RUM-13 | Low | Range accepted/offered by metrics retention (30 d), not sessions retention (7 d) | 12, ui-sweep |
| RUM-14 | Low | Markers tab counter in red even with only the navigation marker | 01 |
| RUM-15 | Medium | Web vitals has no filter by attribute, device or page; `device_type` silently ignored by the API | 09, ui-sweep |
| RUM-16 | Medium | LGPD erasure answered 502 with no body once, with the sessions deleted | 11 |

Confirmed correct (no defect): p50/p75/p95 = exact `percentile_cont`
(5 and 120 samples, apps 02 and 12); stored values = values measured in the
browser (LCP, FCP, TTFB, CLS > 0, slow INP); query string and fragment removed
from the index; grouping by url; session continuity across full navigations;
`identify` before and after the 1st batch, e-mail normalized; facets, filters,
search, sorting and cursor pagination (120 sessions, 0 duplicates); user agent
classification (iPhone, Android, iPad, Windows, headless, Googlebot); bots
excluded from vitals, overview, Pages and breakdowns and included in the list;
`balanced`, `strict`, `maskSelectors` and `blockSelectors` masking in the
browser; empty, loading and error states; 390 px with no horizontal scroll;
label with HTML displayed as text (no XSS); share link refused without replay.

---

## RUM-01 (High): CLS and INP only count pages with problems

**Repro:** `apps/03-layout-shift` (4 stable visits + 2 with CLS 0.313),
`apps/04-slow-interaction` (4 fast clicks + 2 with a 650 ms task),
`apps/01-vanilla-fast` (perfect page).

| App | Expected (web-vitals/CrUX) | Got |
| --- | --- | --- |
| 03 | 6 CLS samples, p75 0.2348, needs improvement | 2 samples, p75 0.313, **poor** |
| 04 | 6 INP samples, p75 ≈ 496 ms, needs improvement | 2 samples, p75 656 ms, **poor** |
| 01 | CLS (0.000) and INP (~16 ms) cards, good | no CLS or INP card |

**Impact:** the main Web vitals card and the Pages table rating classify sites
that are fine as "poor"; Frontend alerts on `cls_p75`/`inp_p75` fire on the
worst case.

**Likely cause:**
- `apps/sdk-browser/src/vitals.ts:134`: CLS is only recorded when the window
  exceeds the current value, which starts at 0: CLS 0 is never reported.
- `apps/sdk-browser/src/vitals.ts:34` and `:144`: `durationThreshold: 40` and
  no `first-input` observer; interactions under 40 ms produce no INP.
  The SDK also does not filter on `interactionId` (a slow hover counts as INP).

**Evidence:** `apps/03-layout-shift/results/ui-rum-pages.png`,
`apps/01-vanilla-fast/results/ui-rum-vitals.png`, `result.json`
(`vitals_por_pagina`: oracle 0 vs SDK null; the key is named `vitals_per_page`
in runs made with the current scripts).

**Suggested fix:** report `CLS: 0` from the start; INP with `first-input` +
`durationThreshold: 16` and only entries with `interactionId` (or use the
`web-vitals` library).

## RUM-02 (High): SPA without soft navigation

**Repro:** `apps/05-spa-router` (pushState/popstate, like React Router; 4
routes and one "back").

**Expected:** urls `/`, `/produtos`, `/produtos/42`, `/carrinho`; 4 page views
per session (8 in total); the load's LCP only on `/`.

**Got:** only url `/`; navigations 1; **one** page view, `/produtos/42`, with
the LCP (84 ms) of the `/` load; overview 2 page views; Pages with one row.
Evidence: `apps/05-spa-router/results/ui-session-pages.png`,
`ui-rum-pages.png`.

**Likely cause:** the SDK does not observe `history.pushState`/`popstate`
(`apps/sdk-browser/src/index.ts`, no hook); a navigation is only counted on
the rrweb Meta event (`apps/services/internal/rum/events.go:189`), emitted on
a real load; the vitals report uses `location.href` at send time
(`apps/sdk-browser/src/vitals.ts:188`: every 15 s or on `pagehide`/`stop`).

**Impact:** React, Vue, Angular and Next.js with client navigation see a
single url and numbers attributed to the wrong page.

## RUM-03 (Medium): errors counted twice

**Repro:** `apps/06-js-errors`. 2 exceptions + 1 rejection + 2 `console.error` +
1 `console.warn` + 1 handled error.

**Expected:** errors 5, console_errors 2, one marker per error.
**Got:** errors **8**, console_errors **5**; each exception and the rejection
show up both as `Console error "Uncaught Error: …"` and as `Error Uncaught Error: …`
(`apps/06-js-errors/results/ui-session-markers.png`).

**Likely cause:** the rrweb console plugin
(`apps/sdk-browser/src/index.ts:101`) already records `window.onerror` and
`unhandledrejection` as console errors, and the SDK adds its own listeners
(`index.ts:306-307`); the server adds up both
(`apps/services/internal/rum/events.go:358` and `MergeClientMarkers`).

## RUM-04 (Medium): XHR invisible

**Repro:** `apps/07-fetch-xhr`. fetch 404, 500, closed port and aborted become
`network_error`; **XHR 503 does not**. network_errors 4 instead of 5.
**Cause:** only `window.fetch` is wrapped (`apps/sdk-browser/src/index.ts:284`).
**Impact:** axios in the browser (XHR adapter), jQuery, Angular HttpClient:
API failures do not show up in Sessions.

## RUM-05 (Medium): attributes set after the 1st batch are lost

**Repro:** `apps/08-multi-page-session`, visitor C calls
`setAttributes({ etapa: 'pos-lote' })` 6 s after opening the page and stays
on it. Got: attributes without `etapa`. Visitor A (setAttributes, then
navigates) works, because every page load resends the `meta`.
**Cause:** attributes only travel in the `meta` of the 1st batch of each page
(`apps/sdk-browser/src/index.ts:153` and `:186`); the collector only reads
them from `in.Meta` (`apps/services/internal/collector/service.go`, block
`if in.Meta != nil`).
**Impact:** in an SPA (login without reload, plan change, feature flags) the
attribute never arrives and there is no error. Suggestion: send attributes in
any batch, like `/identify`.

## RUM-06 (Medium): session detail without replay

**Repro:** `apps/06-js-errors`, `apps/07-fetch-xhr`, `ui-sweep` step 7.
**Got:** the timeline stacks every marker at a single position, at 00:00,
with 10 of 12 controls disabled (`apps/06-js-errors/results/ui-session-timeline.png`,
`ui-sweep/results/session-timeline.png`); the Console tab says "No console output
was recorded" and Network says "No requests were recorded"
(`ui-session-console.png`, `apps/07-fetch-xhr/results/ui-session-network.png`)
while the Markers tab lists the errors.
**Cause:** without `eventsUrl`, `useReplayer` does not initialize `duration` with
`session.duration_ms` (`apps/portal/src/lib/replayer.js:39`); Console and
Network are derived only from replay events (`apps/portal/src/pages/SessionReplay.jsx:109-110`).
**Impact:** this is the case for 100 % of customers today (no plan records
replay). Suggestion: use `session.duration_ms` without replay and show the
`console_error`/`network_error` markers in those tabs (or hide the tabs).

## RUM-07 (Low): Load column always "—"

**Repro:** every app (`apps/01-vanilla-fast/results/ui-rum-pages.png`).
**Cause:** `readNavigationTiming()` runs once in `start()`
(`apps/sdk-browser/src/vitals.ts:73`), with the snippet in `<head>`: `loadEventEnd`
and `domContentLoadedEventEnd` are still 0 (`vitals.ts:174`) and the server
discards 0. Suggestion: re-read Navigation Timing in `report()`.

## RUM-08 (Medium): whole DOM sent on a plan without replay

**Repro:** `apps/11-privacy` (batches captured on the page: ~6.6 KB for a
minimal page, with the full DOM snapshot and the mutations).
The collector answers `replay: false` and discards it.
**Impact:** bandwidth and CPU of the customer's visitors wasted (the bundle is
already ~207 KB uncompressed), page content travelling for no reason.
Suggestion: with `replay: false` in the response, stop rrweb's `record()` and
keep only vitals, console, network and clicks (or publish a "signals only" build).

## RUM-09 (Medium): the client clock decides the session date

**Repro:** `apps/13-forged-ingest`.
- Batch with timestamps **1 year in the future**: 202, session `active` with
  `started_at` 2027, invisible in any range and never expiring (the age check
  `now - StartedAt > max_session_hours` comes out negative).
- Batch from 3.5 h ago: accepted and listed in 24 h.
- Batch from 3 days ago: 409 "session is already closed", **but the session is
  created anyway** and shows up in `range=7d` with `started_at` 3 days ago
  (ghost session).
**Cause:** `startedAt := time.UnixMilli(batch.StartTS)`
(`apps/services/internal/collector/service.go:302`) with no bound relative to
`now()`; `resolve()` inserts the session before the age check
(`service.go:187-206`).
**Impact:** phones with a wrong clock and leaked keys put sessions outside any
window or in the past; comparisons with the previous period and alerts go
wrong. Suggestion: refuse or correct batches outside `now ± 24 h` and validate
before creating the session.

## RUM-10 (Low): CLS has no cap

`apps/services/internal/rum/events.go:273` applies the 10 min cap only to
metrics in ms; CLS 50 was accepted, stored and showed up at the top of the
tenant's Pages table (`ui-sweep` in round 1, before cleanup). Suggestion:
discard CLS > 10.

## RUM-11 (Low): console labels with quotes

`"qa console error 1"` instead of `qa console error 1`
(`apps/06-js-errors/results/ui-session-markers.png`). `consoleText`
(`apps/services/internal/rum/events.go:396`) undoes only one level of JSON; the
rrweb plugin delivers each argument already serialized.

## RUM-12 (Low): host lost in the network label

fetch to `http://127.0.0.1:9/api` becomes `0 GET /api` (`apps/07-fetch-xhr`).
`ShortenURL` (`apps/services/internal/rum/events.go:545`) always cuts the host;
for another origin (external API, CDN) the host is the main information.

## RUM-13 (Low): range above sessions retention

`/api/rum/overview?range=30d` answers 200 with a sessions retention of 7 days
(`apps/12-high-volume`), and the /rum picker offers 15 d and 30 d enabled
(`ui-sweep`). `parseRange` uses `plans.Metrics`
(`apps/services/internal/api/telemetry_red.go:66`); the `rumWindow` comment
(`apps/services/internal/api/rum.go:15`) says sessions retention.

## RUM-14 (Low): Markers counter in red

A session with no error shows "MARKERS 1" in red: the only marker is the
navigation (`apps/01-vanilla-fast/results/ui-session-pages.png`,
`apps/portal/src/pages/SessionReplay.jsx:118`, class `nav-count`).

## RUM-15 (Medium, UX): Web vitals without filters

`/rum` sends only `range` and `env` (`apps/portal/src/api.js:131-134`,
`apps/portal/src/pages/WebVitals.jsx:41-45`): `/rum?attr.app=…` is ignored
(`ui-sweep`). In the API, `/api/rum/vitals?device_type=mobile` answers 200 with
**all** page views (`apps/09-mobile-throttled`): the parameter is silently
ignored (`apps/services/internal/api/rum.go:17`), the opposite of the
`parseSessionQuery` rule ("a filter that is quietly dropped shows the wrong data").
There is no way to see LCP for mobile vs desktop, for one release or for one page.

## RUM-16 (Medium): LGPD erasure with intermittent 502

**Repro:** `apps/11-privacy`. Round 1: 202 "1 session(s) … deleted".
Round 2: **502 with no body** (proxy response), but the data subject's session
was deleted and the others remained. Three requests in a row afterwards: 202 in
97 to 1402 ms.
**Impact:** the operator sees an error on a request that was fulfilled and is
likely to repeat it; the request record (`erasure_requests`) may not have been
written.
**Suspicion:** `privacyErase` runs the `ALTER TABLE … DELETE` on ClickHouse
synchronously (`apps/services/internal/api/account_privacy.go:234` and `:261`)
before deleting the sessions and writing the request; a proxy timeout cuts the
response. Suggestion: enqueue and answer 202 immediately.

---

## Improvements (UX and SDK)

- **M-01** Route templates: `/produto/1` and `/produto/2` are separate rows
  in Pages (app 08); urls with an id (`/pedido/123`) will produce thousands of rows.
- **M-02** Document that a new tab is a new session (sessionStorage per tab,
  app 08).
- **M-03** Trace propagation: 0 of 7 calls in app 07 carried `traceparent`;
  add it for configured origins and link the session to APM.
- **M-04** The query string leaves the browser: the `href` with `?token=` goes
  in the rrweb Meta event and in network urls (app 11). The index strips it
  (`SanitizeURL`), but the replay chunk is stored byte for byte: with replay,
  the token would end up in the bucket. Strip it in the SDK.
- **M-05** "Views" in Pages counts distinct urls per session (PK
  `tenant_id, session_id, url` in `apps/services/internal/db/migrations/016_rum_sessions.sql:95`):
  revisiting `/produto/1` in the same session does not count (app 08: 2 instead of 4).
- **M-06** The page view `started_at` is the time of the 1st vitals report (up
  to 15 s later, or at the end), not of the load.
- **M-07** `stop()` sends `close` even with failed batches and does not wait for
  retries (round 1 of app 02: batches lost to a network error, `close` 200,
  session never showed up).
- **M-08** `/sdk/openobs.js` (old name) answers 404 in HTML; the current path
  is `/sdk/nochaos.js`. Keep a redirect for old snippets.
- **M-09** SDK served with `cache-control: max-age=14400` and no version in the
  url: a fix takes up to 4 h to arrive and there is no way to pin a version.
- **M-10** The rrweb checkout every 5 min (`apps/sdk-browser/src/index.ts:93`)
  emits a new Meta, and every Meta counts as a navigation (`events.go:189`):
  long sessions on a single page will have inflated navigations (code reading,
  not measured).
- **M-11** The Data privacy screen talks only about "events" ("Deletes every event
  containing the value"), but erasure also removes RUM sessions
  (`apps/11-privacy/results/ui-privacy-erasure.png`).
- **M-12** At 390 px the Sessions table shows only Visitor, When and Duration
  without scrolling; LCP and signals (errors, rage) are off screen
  (`ui-sweep/results/mobile-sessions.png`).
- **M-13** Attributes above 32 keys are cut in alphabetical order
  (`rum.ClampAttributes`): important attributes (`run`, `release`) may be the
  ones dropped (app 13). Prefer keeping the first declared ones, or refuse with
  a warning in `debug`.
- **M-14** Collector under 120 visitors (20 concurrent, ~4.5 sessions/s): 240
  sends, only 2xx, 120/120 sessions visible in 26 s. Latency seen from the
  browser varied between rounds (p95 415 ms in one, 1672 ms in another, with 20
  Chromium instances on the same machine); confirm with
  `oop_rum_request_duration_seconds` before treating it as a defect.

## Security (browser key)

- **S-01** (known, #26) The public snippet key is accepted from any origin
  (the preflight echoes the origin, `https://evil.example`) and also on
  `/v1/traces` and `/v1/logs` (200, app 13).
- **S-02** Unverified identity: with the key, anyone can create sessions with
  someone else's `user.email` (`ceo@loja-vitima.example`, app 13,
  `ui-spoofed-identity.png`). Search, the user filter and LGPD erasure trust
  that value; `/v1/rum/identify` also assigns an identity to any session of the
  tenant whose id is known.
- **S-03** Statistics poisoning: vitals up to 10 min (and uncapped CLS,
  RUM-10), arbitrary dates (RUM-09) and the user agent declared in the meta
  (`apps/services/internal/collector/service.go:317`): a bot can declare itself
  Chrome and get into the statistics, or real visits can be hidden as bots.
  Without replay there is no byte limit per session (`MaxSessionBytes` only
  applies with replay, `service.go:209`).
- **S-04** XSS: marker labels with `<img onerror>` and `javascript:` are
  displayed as text (verified, app 13).
- **S-05** Login lockout by IP (`apps/services/internal/api/auth.go:207`):
  failed attempts by another agent of this campaign on the same machine
  locked out login for every account from this IP for about 25 min. In an
  office or behind CGNAT, an attacker can block login for everyone behind the
  same IP.

## Blockers and limitations

- **Replay, player and public links: not testable.** `/api/plans` returns
  `rum.replay: false` for starter, pro, business, scale and custom; `docs/rum.md`
  confirms that only the demo account records. `indie-rum` (Starter) and
  `e2e-tests` (Pro) do not record. Only the behaviour without replay was tested
  (notice, share button missing, `POST /share` → 400).
- `ERR_NETWORK_CHANGED` on the test machine (Docker interfaces of other
  agents) dropped batches and the SDK load on some visits; the harness redoes
  the visit and records it (`machine_network_retries`, `sdk_load_failures` in
  `result.json`). Not a product defect.
- Login blocked by IP (S-05) for about 25 min: apps 04, 05 and 08-10 waited;
  the portal session is now reused across apps.
- The /rum screen covers the whole tenant (no attribute filter, RUM-15): the
  card screenshots include other apps in the same window; the screen vs API
  comparison is done at the same moment.
- An active key `web oop_vs8dZh` (created 21:48 UTC) exists on the account and
  does not appear in the logs of this workstream; it was not revoked (it may
  belong to another agent).
