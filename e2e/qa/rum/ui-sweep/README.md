# ui-sweep: behaviour of the /rum, /sessions and /sessions/:id screens

## Objective
Test the screens independently of any app: states (data, empty, loading,
error), range change, sorting, facets, clear filters, pagination, the timeline
of a session, the share link on a plan without replay, and the phone layout
(390 px). Runs after apps 01..13, over the sessions they left in the `web`
environment of the `indie-rum` account.

## Steps and expected values
| # | Step | Expected |
| --- | --- | --- |
| 1 | `/rum?range=1h&env=web` at 1440 px | KPIs and vitals cards, no JS or API errors |
| 2 | Range picker → "Past 6 hours" | URL and `/api/rum/*` calls switch to `range=6h`; ranges above session retention (7 d) disabled |
| 3 | `/rum?range=90d` | error message or default range, no broken screen |
| 4 | `/rum` and `/sessions` with `env=production` (no RUM) | "No sessions in this range" with install button; "No sessions match" |
| 5 | `/api/rum/vitals` delayed 5 s | loading placeholders |
| 6 | `/sessions`: sort "Longest", Chrome facet, "Clear filters" | `sort=duration` in the URL and the API; `browser=Chrome`; clearing removes both |
| 7 | Session with errors (`/sessions/:id`) | no-replay plan notice, timeline with markers, no share button; `POST /share` → 400 |
| 8 | `/rum` and `/sessions` at 390x844 | no horizontal page scroll, no errors |
| 9 | `/rum?attr.app=02-slow-lcp` | Web vitals filtered by attribute (improvement) |

## Actual result
<!-- result -->
Run `ui-mw43cw4y` at 2026-11-05 22:02:29 UTC, 56 s, account `indie-rum` (plan starter, replay no).

**Verdict: FAILED** (17 ok, 1 failures, 2 caveats).

| Check | Expected | Got | Result |
| --- | --- | --- | --- |
| /rum (1440 px): renders KPIs and vitals without errors | no errors | [] | ok |
| range picker: URL and calls switch to range=6h | range=6h | {"url":"/rum?range=6h&env=web","calls":["/api/rum/overview?range=6h&env=web","/api/rum/vitals?range=6h&env=web","/api/rum/pages?range=6h&env=web&limit=50"]} | ok |
| picker offers only ranges within session retention (7 d) | 15d and 30d disabled (sessions retention 7 d) | none disabled (uses the plan maximum retention) | caveat (`apps/portal/src/components/pickers.jsx:31`) |
| invalid range in the URL: screen shows an error or falls back to the default, without breaking | no error boundary | ["Failed to load resource: the server responded with a status of 400 ()","Failed to load resource: the server responded with a status of 400 ()","Failed to load resource: the server responded with a status of 400 ()"] | ok |
| empty state (env production without RUM): message and install button | No sessions in this range | FRONTEND Web vitals What your visitors experience: Core Web Vitals at p75, errors and rage clicks, measured by the browser SDK and rated against Google's thres | ok |
| /sessions empty: "No sessions match" | No sessions match | FRONTEND Sessions Every recorded visit: who, where, what went wrong. Open one to watch it. production Past 15 minutes Filters With errors With rage clicks Any | ok |
| loading state: placeholders while /api/rum/vitals has not responded | skeleton/loading | {"skel":2,"text":"FRONTEND\nWeb vitals\n\nWhat your visitors experience: Core Web Vitals at p75, errors and rage clicks, measured by the browser SDK and rated against Google's thresholds.\n\nweb\nPast 1 hour\nSESSIONS\n1 | ok |
| sort "Longest": URL sort=duration and call with sort=duration | sort=duration | /sessions?range=1h&env=web&sort=duration | ok |
| facet Browser=Chrome goes into the URL | browser=Chrome | /sessions?range=1h&env=web&sort=duration&browser=Chrome | ok |
| "Clear N filters" clears facet and sort | no browser= or sort= | {"button":"Clear 1 filter","url":"/sessions?env=web"} | ok |
| /sessions without JavaScript or API errors | 0 | [] | ok |
| timeline spreads the markers over the session duration (no replay) | 3 distinct positions (markers in 3 different seconds) | 1 position(s) on the track, 10 of 12 controls disabled | FAIL (`apps/portal/src/lib/replayer.js:39 (duration stays 0 without eventsUrl)`) |
| no replay: share button hidden | missing | missing | ok |
| no replay: API refuses the share link | 400 no recording | 400 this session has no recording to share | ok |
| /sessions/:id without errors | 0 | [] | ok |
| /rum?range=1h&env=web at 390 px: no horizontal page scroll | scrollWidth <= 390 | {"doc":390,"vw":390,"wide":[]} | ok |
| /rum?range=1h&env=web at 390 px: no errors | 0 | [] | ok |
| /sessions?range=1h&env=web at 390 px: no horizontal page scroll | scrollWidth <= 390 | {"doc":390,"vw":390,"wide":[]} | ok |
| /sessions?range=1h&env=web at 390 px: no errors | 0 | [] | ok |
| Web vitals honours attr.* from the URL (filter by release/app) | overview with attr.app | /api/rum/overview?range=1h&env=web | caveat (`apps/portal/src/api.js:131 and pages/WebVitals.jsx:41 (only range and env)`) |

Evidence (cropped screenshots):

- [rum-kpis.png](results/rum-kpis.png)
- [rum-time-picker.png](results/rum-time-picker.png)
- [rum-range-invalid.png](results/rum-range-invalid.png)
- [rum-empty.png](results/rum-empty.png)
- [sessions-empty.png](results/sessions-empty.png)
- [rum-loading.png](results/rum-loading.png)
- [sessions-filters.png](results/sessions-filters.png)
- [session-banner-no-replay.png](results/session-banner-no-replay.png)
- [session-timeline.png](results/session-timeline.png)
- [mobile-rum.png](results/mobile-rum.png)
- [mobile-sessions.png](results/mobile-sessions.png)

Full data (oracle, API responses): [results/result.json](results/result.json).
<!-- /result -->
