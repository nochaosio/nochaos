# 07-fetch-xhr: network calls and trace propagation

## Objective
Network errors counted by type, labels without sensitive data and, if the SDK
supports it, `traceparent` to link the session to the backend trace (APM).

## Injected behavior
The app server answers `/api/ok` 200, `/api/missing` 404, `/api/boom` 500,
`/api/unavailable` 503 and records the headers it receives. The page makes:
fetch 200, fetch 404 with `?token=secret-qa-07`, fetch POST 500, slow fetch 200
(1.5 s), fetch to a closed port (`127.0.0.1:9`, status 0), aborted fetch
(status 0), XHR 200 and XHR 503.

## Expected values
network_errors = 5 (404, 500, refused, aborted, XHR 503); markers
`404 GET /api/missing`, `500 POST /api/boom`, `0 GET …:9/api`, `0 GET /api/ok`,
`503 GET /api/unavailable`; no `secret-qa-07` in the index; SDK requests
(`/v1/rum/`) left out of the list; backend receives `traceparent` (expected improvement).

## Actual result
<!-- result -->
Run `07-mw429tdq` at 2026-11-05 21:32:06 UTC, 31 s, account `indie-rum` (plan starter, replay no).

**Verdict: FAILED** (12 ok, 2 failures, 2 caveats).

| Check | Expected | Got | Result |
| --- | --- | --- | --- |
| page made the 8 calls | 8 | ["f200 200","f404 404","f500 500","refused Failed to fetch","abort AbortError","xhr 200","fslow 200","xhr 503"] | ok |
| session recorded | 1 | 1 | ok |
| fetch 404 becomes network_error | 404 GET /api/missing | ["404 GET /api/missing","500 POST /api/boom","0 GET /api","0 GET /api/ok"] | ok |
| fetch 500 (POST) becomes network_error | 500 POST /api/boom | ["404 GET /api/missing","500 POST /api/boom","0 GET /api","0 GET /api/ok"] | ok |
| refused fetch (status 0) becomes network_error | 0 GET 127.0.0.1:9/api | ["404 GET /api/missing","500 POST /api/boom","0 GET /api","0 GET /api/ok"] | ok |
| aborted fetch (status 0) becomes network_error | 0 GET /api/ok | ["404 GET /api/missing","500 POST /api/boom","0 GET /api","0 GET /api/ok"] | ok |
| XHR 503 becomes network_error | 503 GET /api/unavailable | ["404 GET /api/missing","500 POST /api/boom","0 GET /api","0 GET /api/ok"] | FAIL (`apps/sdk-browser/src/index.ts:281 (only window.fetch is instrumented)`) |
| network_errors = 5 | 5 | 4 | FAIL |
| label without query string (token not indexed) | no secret-qa-07 | ok | ok |
| SDK own requests do not show up | no /v1/rum/ | [] | ok |
| backend receives traceparent (W3C) to correlate with APM | traceparent on same-origin fetch/XHR | 0/7 calls with traceparent | caveat (`apps/sdk-browser/src (no trace propagation support)`) |
| UI /rum: vitals cards match the API (same window) | ["LCP 1.01 s","CLS 0.313","INP 656 ms","FCP 233 ms","TTFB 2 ms"] | ["LCP","CLS","INP","FCP","TTFB"] | ok |
| UI /rum: Pages table shows the app urls | 127.0.0.1:44661 | row present | ok |
| UI /rum: no JavaScript errors or failed API calls | 0 | [] | ok |
| UI /sessions: no JavaScript errors or failed calls | 0 | [] | ok |
| Network tab lists the requests | requests | MARKERS 5 CONSOLE NETWORK PAGES EVENTS INFO  No requests were recorded. | caveat (`apps/portal/src/pages/SessionReplay.jsx:110 (derived only from replay events)`) |

Collector responses seen by the browser: `/v1/rum/events 202` × 2, `/v1/rum/sessions/:id/close 200` × 1.

Evidence (cropped screenshots):

- [ui-rum-vitals.png](results/ui-rum-vitals.png)
- [ui-rum-pages.png](results/ui-rum-pages.png)
- [ui-sessions.png](results/ui-sessions.png)
- [ui-session-markers.png](results/ui-session-markers.png)
- [ui-session-network.png](results/ui-session-network.png)

Full data (oracle, API responses): [results/result.json](results/result.json).
<!-- /result -->

## Analysis
Only `window.fetch` is instrumented (`index.ts:284`): XMLHttpRequest (axios
in XHR mode, jQuery, older libraries) stays invisible (RUM-04). There is no
trace propagation (no `traceparent`), so you cannot go from the session to the
backend trace (improvement M-03). The refused-port label loses the host
(`0 GET /api`), because `ShortenURL` (`events.go:545`) strips the host from
cross-origin urls too. Without replay the Network tab is empty (RUM-06).
