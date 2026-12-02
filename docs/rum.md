# Frontend monitoring and session replay

The Frontend module (flags `module.rum` and `module.replay`) records what
visitors do in the customer's web app. A browser SDK records the page with
rrweb and measures Core Web Vitals. The `rum-collector` receives the batches
at ingestion, derives signals (errors, rage clicks, dead clicks, navigations,
slow pages), stores the recording in object storage and indexes the
aggregates in PostgreSQL. The portal searches sessions, shows Web Vitals per
page and replays a session. Alerts and erasure requests cover the module like
the other signals.

## What the customer sees

| Screen | What it answers |
|---|---|
| Frontend > Web vitals (`/rum`) | Sessions, page views, sessions with errors and rage clicks in the period (with the change against the previous period); LCP, CLS, INP, FCP and TTFB at p75 with their rating (good, needs improvement, poor) and distribution; trend per bucket; slowest pages (ranked by their worst vital, like the Chrome UX Report); browsers and devices |
| Frontend > Sessions (`/sessions`) | Free-text search (user, URL, attributes), facets for browser, OS, device and country (each count excludes its own dimension), errors, rage clicks, status, sorting; cursor pagination; everything in the URL |
| Session (`/sessions/:id`) | rrweb player with a timeline (activity, markers by severity), controls (speed, skip inactivity, next marker, shortcuts), an inspector with markers, console, network, pages (vitals), events and session data; public link with expiry |
| Alerts > Frontend | p75 of a vital (optionally for a URL prefix) or the share of sessions with errors or rage clicks over the window |
| Settings > Get started > Browser | SDK snippet with the account's key |

## How it works

```mermaid
flowchart LR
    sdk["@nochaos/browser<br/>rrweb and Web Vitals"] -->|"POST /v1/rum/events<br/>gzip, Bearer oop_..."| envoy["Envoy<br/>CORS before authz"]
    envoy -->|"ext_authz: key, status, quota"| authz
    envoy --> col["rum-collector (oop-ingest)"]
    col -->|"1. gzip chunk"| s3[("Garage<br/>bucket sessions")]
    col -->|"2. aggregates, increments"| pg[("PostgreSQL<br/>rum_sessions, rum_page_views")]
    col -->|"bytes and events"| usage[("usage_minute, usage_day")]
    api["api"] --> pg
    api -->|"NDJSON per chunk"| s3
    portal --> api
    alerter --> pg
```

- Ingestion. The SDK sends batches (`session_id`, `seq`, rrweb events, `meta`
  on the first one, optional markers) to `/v1/rum/events` on the ingestion
  host, with the same API key as the other signals. `authz` validates the key
  and returns `x-tenant-id` and `x-oop-env`; the `/v1/rum/` prefix is the
  `sessions` signal for quotas and rate limits. Envoy answers the CORS
  preflight before `authz`, since the preflight carries no key.
- Collector. Idempotent on `(session_id, seq)`: a repeated batch is
  acknowledged and not stored; a `seq` that skips ahead is accepted and the
  session is marked `has_gaps`. The first batch must contain a full snapshot
  (type 2) or the session is refused, since it could never be replayed. The
  chunk is written to the bucket before the index row: a crash in between
  leaves an orphan chunk (harmless, retention removes it), never an index that
  promises data the bucket does not have. Browser, OS and device come from the
  user agent on the server, not from the client. Query strings are removed
  from URLs before indexing.
- Derived signals (`internal/rum`): rage click (3 clicks within 1 s inside
  30 px or on the same node), dead click (a click with no mutation within 3 s,
  never at the edge of a batch), console and network errors (status 400 or
  above, or 0), navigations, inactivity, and Web Vitals rated on the server
  with Google's thresholds (the client does not pick the rating). A soft
  navigation of a single-page app (custom event `nochaos/navigation@1`)
  counts as a navigation and a page view of its own. The console copy of an
  uncaught error is flagged `uncaught` by the SDK and not counted again (the
  SDK's error marker counts it).
- Client clock: a batch with events more than 5 min ahead of the server, or
  older than the plan's session retention, is refused with 400; a new session
  older than `max_session_hours` is refused with 409 before any row is
  created. CLS above 10 and any other vital above 10 min are discarded.
- SDK (`apps/sdk-browser`): CLS is reported as 0 for a page without shifts
  and INP for every page with an interaction (web-vitals semantics), on
  `pagehide` and `visibilitychange` to hidden. Route changes (`pushState`,
  `replaceState`, `popstate`, `hashchange`) start a new page: CLS and INP go
  to the route they happened on, load metrics to the first route only. fetch
  and XMLHttpRequest are both recorded. When the collector acknowledges a
  batch with `replay: false`, the SDK stops the DOM recording for the rest of
  the session and sends only signals (console, network, clicks, an empty
  DOM-change tick for dead clicks, navigations and vitals).
- Recording: whether the DOM recording is stored is the `replay` module's
  flag and the limits of the installation; read-only users always record, so
  replay can be shown. Each session is capped (`max_session_bytes`,
  `max_session_hours`).
- Index (`internal/rumstore`): counters applied as relative increments
  (concurrent batches compose without read-modify-write), keyset pagination,
  trigram search, attributes in GIN, page views with the worst value per URL.
  Retention deletes whole days per tenant (prefix in the bucket, range in the
  index). The reaper closes sessions idle for 30 minutes or older than 8
  hours: a session ends at its last event, not at the close call.
- Replay (`api`): `GET /api/sessions/{id}/events` streams NDJSON per chunk, so
  the player starts before the download finishes; `?from=&to=` skips chunks
  outside the window without opening them (chunk 1 is never skipped). Public
  links (`/share/<token>`) store only the token hash, expire (up to 30 days)
  and strip the visitor's identity.
- Privacy. Inputs are masked in the browser before any event leaves the page
  (`privacy: balanced`; `strict` masks all text). An erasure request (Data
  privacy) deletes the sessions identified by the value (email or user id)
  and their recordings.
- Usage. The collector accumulates bytes and events per tenant and writes
  `usage_minute` and `usage_day` every 5 s (not through Flink); the API reads
  the month total there and publishes storage per tenant to Redis every
  minute.

## Where it lives

| Path | What |
|---|---|
| `apps/sdk-browser/` | SDK (`@nochaos/browser`): recording, transport with retry and backpressure, vitals; served by the portal at `/sdk/nochaos.js` |
| `apps/services/internal/rum` | Domain: model, event analysis, user agent, vitals rating |
| `apps/services/internal/objstore` | gzip chunks in S3 (`tenants/<id>/<day>/<session>/chunks/NNNNNN.json.gz`), in memory for tests |
| `apps/services/internal/rumstore` | PostgreSQL index: sessions, page views, search, stats, links, lifecycle, usage |
| `apps/services/internal/collector`, `cmd/rum-collector` | Ingestion service on `/v1/rum/*` |
| `apps/services/internal/api/rum.go` | `/api/rum/*`, `/api/sessions*`, `/api/public/sessions/*`, jobs (reaper, retention, storage) |
| `apps/services/internal/alerts` | Rule kind `rum` |
| `apps/services/internal/db/migrations/016_rum_sessions.sql` | Tables and indexes |
| `apps/portal/src/pages/{WebVitals,Sessions,SessionReplay}.jsx`, `lib/{rum,replayer}.js` | Screens, player and testable helpers |
| `dev/config/envoy.yaml` | Route `/v1/rum/` to `rum-collector` on the ingest listener, with CORS and ext_authz |
| `dev/garage/`, `dev/modules.json` | Development Garage and the `rum` and `replay` entries of `make dev` |

## Bots and synthetic tests

The user agent is classified on the server (`internal/rum/useragent.go`).
Headless browsers (`HeadlessChrome`, Playwright, Puppeteer) and crawlers get
`device_type = bot` and are left out of Web Vitals and the funnel, so a
customer's synthetic tests do not skew the measurements. This applies to the
Web vitals screens (summary, vitals, pages, breakdowns) and to Frontend
alerts; the Sessions list still shows them (device facet `bot`). The API
accepts `?bots=include` on `/api/rum/*` for anyone who wants to see their own
synthetic tests. To be measured like real users, a synthetic test must emulate
a regular Chrome.

## Decisions

- Recordings in object storage, index in the platform PostgreSQL. The tenant
  Grafana does not read sessions, so no per-session metadata file or daily
  rollup is written to the bucket; PostgreSQL is already HA and holds the
  other per-tenant analytics. One write less per batch on the hot path.
- Own collector, outside Kafka. An rrweb batch is hundreds of KB and its value
  is the recording, not stream analytics; Kafka would only add latency and a
  message size limit. The collector runs in `oop-ingest` behind the same Envoy
  and `authz` as the OTLP gateways.
- Two modules. `rum` is the product (vitals, pages, session list); `replay` is
  the playback. The flag decides what the account sees; the plan decides what
  is stored.
- The portal CSP is relaxed for images, styles, fonts and media (`https:`):
  the player iframe inherits the page policy and must load the recorded site's
  resources. Scripts still come only from the portal's own origin.
- The key on the page is public by design. It can only write to its own
  account and environment, and the route's CORS accepts any origin. To expose
  less, use `fetchCredentials` with short-lived keys from your own backend.

## Tests

```bash
cd apps/services && go test ./internal/rum ./internal/rumstore ./internal/collector ./internal/objstore
make test-integration          # end-to-end ingestion against a throwaway PostgreSQL
cd apps/sdk-browser && npm test
cd apps/portal && npx vitest run src/lib/rum.test.js
make dev && make dev-test      # loadgen sessions arrive, replay plays, CORS, 401, 400, public link
make dev-demo                  # a page on :18090 recorded by the SDK: your clicks show up in Frontend > Sessions
```

### Trying it by hand

1. `make dev` (or `make dev MODULES=rum,replay`) and sign in at
   `http://localhost:18080` as `alice` / `alice-password-123`. The loadgen
   creates synthetic sessions every minute, so Frontend > Web vitals and
   Sessions are populated.
2. `make dev-demo` serves `dev/rum-demo/index.html` with `alice`'s key filled
   in. Open `http://localhost:18090`, type in the form (masked in the replay),
   click the dead button several times (rage click), and trigger the console
   error, the 404 request, the exception and `identify`. Within 15 s the
   session shows up in Sessions with the error and rage counters and the user
   `demo@example.com`.
3. Usage shows the `sessions` signal growing; Alerts > New offers the Frontend
   kind (for example `lcp_p75 > 2500` for a URL).
4. Recordings are stored only where replay is entitled (today the demo
   account), so the player and share links are tried with "Explore the live
   demo".
