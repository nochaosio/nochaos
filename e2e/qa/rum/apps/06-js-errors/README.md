# 06-js-errors: JavaScript errors

## Objective
Exact error counts by type (uncaught exception, rejected promise,
console.error) and what must not count (console.warn, caught error).

## Injected behavior
`site/index.html`: buttons that trigger, in this order, `throw` in a setTimeout,
`Promise.reject` without catch, 2 × `console.error`, 1 × `console.warn`, an error
inside try/catch and a `TypeError` (`undefined.x`) in a setTimeout.

## Steps
1. The "with errors" visitor clicks the 6 buttons (0.7 s apart), `stop()`.
2. The "clean" visitor only opens the page.
3. API: detail (counters, markers), overview (error_sessions, error_rate),
   filters `has_errors=true|false`, sort `sort=errors`.
4. UI: list, Markers tab, Console tab and the session timeline.

## Expected values
| Counter | Expected |
| --- | --- |
| errors | 5 (2 exceptions + 1 rejection + 2 console.error) |
| console_errors | 2 |
| error markers | 3 (uncaught, TypeError, rejection), one per error |
| console_error markers | 2 |
| warn and caught error | do not count |
| overview | 1 of 2 sessions with errors, error_rate 0.5 |

## Actual result
<!-- result -->
Run `06-mw4292tg` at 2026-11-05 21:31:32 UTC, 34 s, account `indie-rum` (plan starter, replay no).

**Verdict: FAILED** (14 ok, 4 failures, 1 caveats).

| Check | Expected | Got | Result |
| --- | --- | --- | --- |
| browser recorded 3 uncaught errors (pageerror) | 3 | ["qa uncaught exception","qa unhandled rejection","Cannot read properties of undefined (reading 'x')"] | ok |
| two sessions | 2 | 2 | ok |
| errors = 5 (2 exceptions + 1 rejection + 2 console.error) | 5 | 8 | FAIL (`apps/services/internal/rum/events.go:356 + apps/sdk-browser/src/index.ts:355`) |
| console_errors = 2 (warn does not count) | 2 | 5 | FAIL |
| marker for the uncaught exception | error: qa uncaught exception | ["console_error:\"Uncaught Error: qa uncaught exception\"","error:Uncaught Error: qa uncaught exception","console_error:\"Uncaught (in promise) Error: qa unhandled rejection\"","error:qa unhandled rejection","console_err | ok |
| marker for the TypeError | error: Cannot read properties of undefined (reading 'x') | ["console_error:\"Uncaught Error: qa uncaught exception\"","error:Uncaught Error: qa uncaught exception","console_error:\"Uncaught (in promise) Error: qa unhandled rejection\"","error:qa unhandled rejection","console_err | ok |
| marker for the rejected promise | error: qa unhandled rejection | ["console_error:\"Uncaught Error: qa uncaught exception\"","error:Uncaught Error: qa uncaught exception","console_error:\"Uncaught (in promise) Error: qa unhandled rejection\"","error:qa unhandled rejection","console_err | ok |
| console_error markers (2) | 2 | ["\"Uncaught Error: qa uncaught exception\"","\"Uncaught (in promise) Error: qa unhandled rejection\"","\"qa console error 1\"","\"qa console error 2\" {\"code\":42}","\"Uncaught TypeError: Cannot read properties of unde | FAIL |
| each exception appears only once (no duplicate via the console plugin) | 1 | ["console_error:\"Uncaught Error: qa uncaught exception\"","error:Uncaught Error: qa uncaught exception"] | FAIL |
| caught error and warn do not become markers | absent | [] | ok |
| overview: 1 of 2 sessions with errors (50 %) | 1 / 0.5 | 1 / 0.5 | ok |
| filter has_errors=true returns only the session with errors | 7f4f98ef | ["7f4f98ef"] | ok |
| filter has_errors=false returns only the clean one | 440e8600 | ["440e8600"] | ok |
| "Most errors" sort puts the session with errors first | 7f4f98ef | ["7f4f98ef:8","440e8600:0"] | ok |
| UI /rum: vitals cards match the API (same window) | ["LCP 1.01 s","CLS 0.313","INP 656 ms","FCP 238 ms","TTFB 2 ms"] | ["LCP","CLS","INP","FCP","TTFB"] | ok |
| UI /rum: Pages table shows the app urls | 127.0.0.1:36401 | row present | ok |
| UI /rum: no JavaScript errors or failed API calls | 0 | [] | ok |
| UI /sessions: no JavaScript errors or failed calls | 0 | [] | ok |
| Console tab shows the recorded console.error calls | qa console error 1/2 | MARKERS 9 CONSOLE NETWORK PAGES EVENTS INFO  No console output was recorded. | caveat (`apps/portal/src/pages/SessionReplay.jsx:109 (derived only from replay events)`) |

Collector responses seen by the browser: `/v1/rum/events 202` × 3, `/v1/rum/sessions/:id/close 200` × 2.

Evidence (cropped screenshots):

- [ui-rum-vitals.png](results/ui-rum-vitals.png)
- [ui-rum-pages.png](results/ui-rum-pages.png)
- [ui-sessions.png](results/ui-sessions.png)
- [ui-session-markers.png](results/ui-session-markers.png)
- [ui-session-console.png](results/ui-session-console.png)
- [ui-session-timeline.png](results/ui-session-timeline.png)

Full data (oracle, API responses): [results/result.json](results/result.json).
<!-- /result -->

## Analysis
Each uncaught exception and each rejected promise is counted **twice**: the
rrweb console plugin (`index.ts:101`) records `window.onerror` and
`unhandledrejection` as a "console error" ("Uncaught Error: …") and the SDK
itself adds an `error` marker for the same event (`index.ts:306-307`).
errors = 8 instead of 5, console_errors = 5 instead of 2 (RUM-03). Console
labels appear wrapped in JSON quotes (`"qa console error 1"`) because
`consoleText` (`events.go:396`) does not undo the double serialization (RUM-11).
Without replay, the Console tab and the timeline are empty/collapsed (RUM-06).
