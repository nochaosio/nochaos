# qa/rum: RUM test apps (Web vitals and Sessions)

Pre-production campaign for nochaos.io frontend monitoring:
`/rum` (Web vitals), `/sessions` (list) and `/sessions/:id` (detail and replay).

Each app in `apps/NN-name/` is a small site served on `127.0.0.1` with the
snippet copied from **Get started > Browser** (`/setup?method=browser`), visited
by real Chromium (puppeteer-core) with controlled behaviour, so the expected
Web Vitals are known. An **oracle** runs in the browser itself
(PerformanceObserver with the definitions of Google's web-vitals library) and
measures what the SDK should report; the test compares that value with what
the index stored (`/api/sessions/:id`), with the aggregate (`/api/rum/vitals`,
`percentile_cont` recomputed in the test) and with the screen.

Defects, improvements and security notes: [FINDINGS.md](FINDINGS.md).

## Matrix app → metrics → verdict

| App | What it injects | Metrics and signals checked |
| --- | --- | --- |
| [01-vanilla-fast](apps/01-vanilla-fast/README.md) | light page, trivial click | LCP/FCP/TTFB good, CLS 0, low INP, 0 errors |
| [02-slow-lcp](apps/02-slow-lcp/README.md) | main image delayed 1 to 5 s | LCP per visit, p50/p75/p95, rating, distribution, slow page marker |
| [03-layout-shift](apps/03-layout-shift/README.md) | 400 px banner with no reserved space (CLS 0.3125) in 2 of 6 visits | CLS per visit, p75 including stable visits, Pages rating |
| [04-slow-interaction](apps/04-slow-interaction/README.md) | 650 ms long task on click in 2 of 6 visits | INP per visit, p75, marker, no dead/rage click |
| [05-spa-router](apps/05-spa-router/README.md) | SPA with pushState/popstate | page views per route, navigations, vitals attribution |
| [06-js-errors](apps/06-js-errors/README.md) | exceptions, rejection, console.error/warn, handled error | counters, markers, error_rate, filters, sorting, tabs |
| [07-fetch-xhr](apps/07-fetch-xhr/README.md) | fetch 200/404/500/refused/aborted, XHR 200/503 | network_errors, labels without token, traceparent |
| [08-multi-page-session](apps/08-multi-page-session/README.md) | 6 page loads, identify, setAttributes, 2nd tab | continuity, url grouping, user, duration, attributes |
| [09-mobile-throttled](apps/09-mobile-throttled/README.md) | iPhone/Android with 4x CPU and slow 4G, iPad, desktop | device/OS/browser facets, screen, vitals per device |
| [10-bot-traffic](apps/10-bot-traffic/README.md) | headless, Googlebot and human | bots in the list, out of vitals/overview/Pages/breakdowns |
| [11-privacy](apps/11-privacy/README.md) | form, maskSelectors, blockSelectors, strict, token in the url | what leaves the browser, index, LGPD erasure |
| [12-high-volume](apps/12-high-volume/README.md) | 120 visitors, 20 concurrent, LCP from 0 to 3 s | exact counts, p75 over 120 samples, pagination, sorting, collector |
| [13-forged-ingest](apps/13-forged-ingest/README.md) | requests forged with the public key | client dates, absurd vitals, fake identity, XSS, limits |
| [ui-sweep](ui-sweep/README.md) | (uses the apps' sessions) | empty/loading/error states, range, sorting, facets, timeline, 390 px |

### Verdicts of the last run

<!-- matrix -->
| App | Title | Verdict | ok / failures / caveats | What failed |
| --- | --- | --- | --- | --- |
| [01-vanilla-fast](apps/01-vanilla-fast/README.md) | Fast vanilla (baseline) | **FAILED** | 15 / 2 / 0 | CLS: page without shift counts as a 0 sample (good); INP: fast click produces a sample (good) |
| [02-slow-lcp](apps/02-slow-lcp/README.md) | Slow LCP (delayed main image) | **PASSED** | 21 / 0 / 0 | — |
| [03-layout-shift](apps/03-layout-shift/README.md) | Layout shift (CLS > 0.25) | **FAILED** | 14 / 4 / 0 | CLS: samples include stable pages (CLS 0); CLS p75 = percentile_cont including zeros; CLS rating of the p75; Pages: cls_p75 and rating of the url (worst vital) |
| [04-slow-interaction](apps/04-slow-interaction/README.md) | Slow interaction (INP poor) | **FAILED** | 16 / 3 / 0 | INP: samples include the fast interactions; INP p75 = percentile_cont of the six interactions; INP rating of the p75 |
| [05-spa-router](apps/05-spa-router/README.md) | SPA with client-side routing | **FAILED** | 7 / 7 / 0 | session urls = visited routes; navigations = 4 routes + back; page views: one per route (soft navigation); load LCP attributed to "/"; no SPA route inherits the initial load LCP; Pages: one row per route with views = vis |
| [06-js-errors](apps/06-js-errors/README.md) | JavaScript errors | **FAILED** | 14 / 4 / 1 | errors = 5 (2 exceptions + 1 rejection + 2 console.error); console_errors = 2 (warn does not count); console_error markers (2); each exception appears only once (no duplicate via the console plugin); (c) Console tab show |
| [07-fetch-xhr](apps/07-fetch-xhr/README.md) | fetch, XHR and trace propagation | **FAILED** | 12 / 2 / 2 | XHR 503 becomes network_error; network_errors = 5; (c) backend receives traceparent (W3C) to correlate with APM; (c) Network tab lists the requests |
| [08-multi-page-session](apps/08-multi-page-session/README.md) | Session across several pages | **FAILED** | 22 / 1 / 1 | C: setAttributes() after the 1st batch, on the same page, reaches the session; (c) Pages: a revisit in the same session counts as a new page view |
| [09-mobile-throttled](apps/09-mobile-throttled/README.md) | Mobile with throttled CPU and network | **PASSED WITH NOTES** | 29 / 0 / 1 | (c) Web vitals filterable by device (mobile vs desktop) |
| [10-bot-traffic](apps/10-bot-traffic/README.md) | Bot traffic | **PASSED** | 21 / 0 / 0 | — |
| [11-privacy](apps/11-privacy/README.md) | Privacy and LGPD | **FAILED** | 23 / 2 / 1 | (c) query string with token does not leave the browser; erasure request accepted; response reports 1 session deleted |
| [12-high-volume](apps/12-high-volume/README.md) | High volume (concurrent sessions) | **PASSED WITH NOTES** | 23 / 0 / 1 | (c) range=30d above the plan session retention (7 days) is rejected or capped |
| [13-forged-ingest](apps/13-forged-ingest/README.md) | Forged ingest with the browser key | **FAILED** | 8 / 4 / 3 | batch dated 1 year in the future should be rejected; (c) absurd vitals (CLS 50) should be rejected; (c) browser key accepts only /v1/rum (traces); rejected batch (409) leaves no session in the index; future session: invi |
| [ui-sweep](ui-sweep/README.md) | UI sweep of /rum and /sessions | **FAILED** | 17 / 1 / 2 | (c) picker offers only ranges within session retention (7 d); timeline spreads the markers over the session duration (no replay); (c) Web vitals honours attr.* from the URL (filter by release/app) |
<!-- /matrix -->

`(c)` = caveat (improvement, not a defect). Details of each check, with
expected and got, in each app's README; raw data in
`apps/NN/results/result.json`.

## Round 2: after the fixes (2026-11-05, commit 0f94c48 in production)

Round 1 (before) is in `apps/*/results-before-fix/` (and `ui-sweep/results-before-fix/`); round 2 in `apps/*/results/`.

| App | Round 1 | Round 2 |
| --- | --- | --- |
| 01-vanilla-fast | FAILED | PASSED (19 ok, 0 failures, 0 caveats) |
| 02-slow-lcp | PASSED | PASSED (22 ok, 0 failures, 0 caveats) |
| 03-layout-shift | FAILED | PASSED (18 ok, 0 failures, 0 caveats) |
| 04-slow-interaction | FAILED | PASSED (20 ok, 0 failures, 0 caveats) |
| 05-spa-router | FAILED | PASSED (14 ok, 0 failures, 0 caveats) |
| 06-js-errors | FAILED | PASSED WITH NOTES (18 ok, 0 failures, 1 caveats) |
| 07-fetch-xhr | FAILED | PASSED WITH NOTES (14 ok, 0 failures, 2 caveats) |
| 08-multi-page-session | FAILED | PASSED WITH NOTES (23 ok, 0 failures, 1 caveats) |
| 09-mobile-throttled | PASSED WITH NOTES | PASSED WITH NOTES (30 ok, 0 failures, 1 caveats) |
| 10-bot-traffic | PASSED | PASSED (23 ok, 0 failures, 0 caveats) |
| 11-privacy | FAILED | PASSED WITH NOTES (25 ok, 0 failures, 1 caveats) |
| 12-high-volume | PASSED WITH NOTES | PASSED WITH NOTES (23 ok, 0 failures, 1 caveats) |
| 13-forged-ingest | FAILED | PASSED WITH NOTES (12 ok, 0 failures, 3 caveats) |
| ui-sweep | FAILED | FAILED (17 ok, 1 failures, 2 caveats) |

Fixed between rounds: RUM-01 to 05, 07 to 12 and 14 (see [FINDINGS.md](FINDINGS.md)). App 08
failed on the first attempt of round 2 because the harness redid a visit after
`ERR_NETWORK_CHANGED` (containers from another workstream starting up); run alone, it passed. `ui-sweep` fails only
on RUM-06 (timeline without replay), open in nochaosio/nochaos#68.

## How to run

```bash
cd qa/rum
./run-all.sh                 # every app, one at a time, then the UI sweep
./run-all.sh 03 06           # only some
VISITORS=200 ./run-all.sh 12
node lib/report.mjs          # rewrites the "Actual result" section of the READMEs and the matrix above
```

Requirements: Node 22+, Chromium (`CHROME=/usr/bin/chromium`), `npm install` at
the repository root. Account: `indie-rum` (Starter plan, RUM without replay),
credentials read at runtime from `results/preprod/accounts.json`; no password
or key is written under `qa/`. Each app creates an API key in the `web`
environment and revokes it at the end (when the 3-key limit is full, it uses
the account's `web` key). The portal session is reused across apps in a file
outside the repository (`RUM_TMP`), because login is rate limited per IP.

## How the data stays isolated

- Each run has a `run` (`attr.run=<NN>-<base36>`) in the snippet attributes:
  every API query filters by it, so runs and other agents never mix.
- The `/rum` screen does not accept an attribute filter (see FINDINGS RUM-15):
  the `/rum` screenshots show the whole tenant in the 15 min window, and the
  test compares the screen with the API read at the same moment (before and
  after). Each app runs on its own port, so its Pages table row is its own.
- Cropped screenshots (`qa/lib/shot.mjs`): vitals card, Pages row, the run's
  session list, inspector tab. Never the full page.

## Files

```
run-all.sh            runs the apps in order and prints the matrix
lib/harness.mjs       account, key, snippet, local server, visitors, oracle, API, screenshots, result.json
lib/png.mjs           noise PNG (Chrome ignores "flat" images for LCP)
lib/report.mjs        generates the "Actual result" section of the READMEs and the matrix
apps/NN-*/            site/, run.mjs, README.md (desk check), results/
ui-sweep/             sweep of the screens
FINDINGS.md           defects, improvements and security
```

## Replay and share links

No plan records replay today: `GET /api/plans` returns `rum.replay: false`
for starter, pro, business, scale and custom, and `docs/rum.md` confirms it ("No
plan stores recordings today", only the demo account). The `e2e-tests` account
is on the Pro plan, also without replay. That is why the player, seek, speed and
public link (`/share/<token>`) could not be tested with our own recording:
`ui-sweep` checks the behaviour without replay (notice, share button missing,
`POST /api/sessions/:id/share` → 400 "this session has no recording to share").
