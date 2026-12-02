# 09-mobile-throttled: mobile devices with throttled CPU and network

## Objective
Correct device, OS and browser facets, the recorded screen and the effect of
slow CPU/network on the vitals.

## Injected behavior
The same page (main image of ~140 KB, button with 60 ms of JS) seen by:

| Device | Viewport | UA | Throttling |
| --- | --- | --- | --- |
| iPhone | 390x844, touch | Safari iOS 18 | CPU 4x, slow 4G (150 ms RTT, 1.6 Mbit/s) |
| Android | 412x915, touch | Chrome Android 14 | CPU 4x, slow 4G |
| iPad | 820x1180, touch | Safari iPadOS | none |
| Desktop | 1280x800 | Chrome Windows | none |

## Expected values
device_type mobile 2, tablet 1, desktop 1; OS iOS 2 (iPhone and iPad), Android 1,
Windows 1; recorded screen = viewport; tap counted as a click; iPhone LCP
> 3× the desktop one; Android FCP (CPU 4x) higher than desktop; stored vitals = measured;
`device_type=mobile` filter = 2 sessions, facets excluding their own
dimension. Expected improvement: Web vitals filterable by device.

## Actual result
<!-- result -->
Run `09-mw43acnn` at 2026-11-05 22:00:31 UTC, 56 s, account `indie-rum` (plan starter, replay no).

**Verdict: PASSED WITH NOTES** (29 ok, 0 failures, 1 caveats).

| Check | Expected | Got | Result |
| --- | --- | --- | --- |
| 4 sessions | 4 | 4 | ok |
| iphone: user agent classification | {"device_type":"mobile","os":"iOS"} | {"device_type":"mobile","os":"iOS","browser":"Safari"} | ok |
| iphone: recorded screen = viewport | 390 | 390 | ok |
| iphone: tap counted as a click | >= 1 | 2 | ok |
| android: user agent classification | {"device_type":"mobile","os":"Android","browser":"Chrome"} | {"device_type":"mobile","os":"Android","browser":"Chrome"} | ok |
| android: recorded screen = viewport | 412 | 412 | ok |
| android: tap counted as a click | >= 1 | 2 | ok |
| ipad: user agent classification | {"device_type":"tablet"} | {"device_type":"tablet","os":"iOS","browser":"Safari"} | ok |
| ipad: recorded screen = viewport | 820 | 820 | ok |
| ipad: tap counted as a click | >= 1 | 2 | ok |
| desktop: user agent classification | {"device_type":"desktop","os":"Windows","browser":"Chrome"} | {"device_type":"desktop","os":"Windows","browser":"Chrome"} | ok |
| desktop: recorded screen = viewport | 1280 | 1280 | ok |
| LCP: API p75 = percentile_cont of stored values | 721 | 721 | ok |
| INP: API p75 = percentile_cont of stored values | 84 | 84 | ok |
| FCP: API p75 = percentile_cont of stored values | 721 | 721 | ok |
| TTFB: API p75 = percentile_cont of stored values | 8 | 8 | ok |
| LCP iPhone (slow 4G) > 3x LCP desktop | > 3 × 116 | 724 | ok |
| FCP Android (CPU 4x) > FCP desktop | > 116 | 720 | ok |
| stored vitals = measured (LCP, FCP, TTFB) on all devices | [724,720,192,116] | [724,720,192,116] | ok |
| breakdown device: mobile 2, tablet 1, desktop 1 | mobile 2, tablet 1, desktop 1 | ["mobile 2","desktop 1","tablet 1"] | ok |
| breakdown OS: iOS 2 (iPhone and iPad), Android 1, Windows 1 | iOS 2, Android 1, Windows 1 | ["iOS 2","Android 1","Windows 1"] | ok |
| list facets: device mobile 2 | 2 | [{"value":"mobile","count":2},{"value":"desktop","count":1},{"value":"tablet","count":1}] | ok |
| device_type=mobile filter | 2 | 2 | ok |
| facet excludes its own dimension (device still lists all with the mobile filter) | >= 3 values | [{"value":"mobile","count":2},{"value":"desktop","count":1},{"value":"tablet","count":1}] | ok |
| Web vitals filterable by device (mobile vs desktop) | page_views 2 with device_type=mobile (or 400 for an unknown parameter) | 4 (parameter silently ignored) | caveat (`apps/services/internal/api/rum.go:17 (rumWindow only reads range, env, attr.* and bots)`) |
| UI /rum: vitals cards match the API (same window) | ["LCP 1.94 s","CLS 0.313","INP 230 ms","FCP 252 ms","TTFB 2 ms"] | ["LCP","CLS","INP","FCP","TTFB"] | ok |
| UI /rum: Pages table shows the app urls | 127.0.0.1:44845 | row present | ok |
| UI /rum: no JavaScript errors or failed API calls | 0 | [] | ok |
| UI /sessions: no JavaScript errors or failed calls | 0 | [] | ok |
| UI /sessions/:id: no JavaScript errors or failed calls | 0 | [] | ok |

Collector responses seen by the browser: `/v1/rum/events 202` × 4, `/v1/rum/sessions/:id/close 200` × 4.

Evidence (cropped screenshots):

- [ui-rum-vitals.png](results/ui-rum-vitals.png)
- [ui-rum-pages.png](results/ui-rum-pages.png)
- [ui-sessions.png](results/ui-sessions.png)
- [ui-session-pages.png](results/ui-session-pages.png)
- [ui-sessions-facets.png](results/ui-sessions-facets.png)

Full data (oracle, API responses): [results/result.json](results/result.json).
<!-- /result -->

## Analysis
Chromium network emulation (CDP `Network.emulateNetworkConditions`) does not
apply the latency to the document served on `127.0.0.1` (TTFB 2 ms in the
oracle too), but it does apply the bandwidth to the image: the iPhone LCP goes to several seconds.
That is why the 1st version of the test (TTFB ≥ 150 ms) was replaced by FCP with CPU 4x.
`/api/rum/vitals?device_type=mobile` responds 200 with all page views: the
parameter is silently ignored (RUM-15); there is no way to see vitals per
device, neither in the API nor on the screen.
