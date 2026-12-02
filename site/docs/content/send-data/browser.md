---
title: Browser (RUM)
description: One script tag records Core Web Vitals, errors, rage and dead clicks of real visitors, and optionally the session itself.
order: 7
---

The browser SDK measures what your visitors experience: Core Web Vitals on
every page, JavaScript and network errors, rage clicks and dead clicks, and
the visit itself as a DOM recording you can replay. It feeds
[Frontend › Web vitals and Sessions](/frontend/web-vitals-and-sessions/).

## Add it to your pages

Put this before your own scripts:

```html
<script src="https://nochaos.example.com/sdk/nochaos.js"></script>
<script>
  Nochaos.init({
    endpoint: 'https://ingest.nochaos.example.com',
    apiKey: '<YOUR_API_KEY>',     // write-only: safe in a page
    privacy: 'balanced',          // inputs masked in the browser; 'strict' masks all text
    attributes: { release: '2026.10.3' },
  });
</script>
```

The script is served by the platform, so it never drifts from the version the
ingestion expects.

### Is a key in a page safe?

Yes, by design. An API key can only **write** into its own account and
environment; it cannot read anything. The worst someone can do with a key
copied from your page is send sessions into your account, which is bounded by
your account's rate limit and its 1 GB of session storage. If you would rather not ship a long-lived
key, use `fetchCredentials` to get a short-lived one from your own backend.

## Identify the visitor

After login, tell the recorder who is on the page. It makes sessions
searchable by user and lets a [data erasure request](/account/data-privacy/)
find them.

```js
const recorder = Nochaos.init({ /* ... */ });
recorder?.identify({ id: user.id, email: user.email, name: user.name });
```

`init` returns `null` when the visitor is not sampled (see `sampleRate`), hence
the `?.`.

## Options

| Option | Default | What it does |
|---|---|---|
| `endpoint` | required | The ingestion base URL. |
| `apiKey` | required* | An `oop_…` key. *Or `fetchCredentials`. |
| `fetchCredentials` | none | `async () => ({ apiKey })`, to mint short-lived keys from your backend. |
| `user` | none | `{ id, email, name }`; can also be set later with `identify()`. |
| `attributes` | `{}` | Up to 32 indexed string attributes, such as `release` or `tenant`. Searchable in Sessions. |
| `privacy` | `balanced` | `balanced` masks inputs; `strict` also masks all page text; `off` masks nothing. |
| `maskSelectors` | none | CSS selectors whose subtrees are always masked. |
| `blockSelectors` | none | CSS selectors whose subtrees are never recorded. |
| `sampleRate` | `1` | Fraction of visitors recorded, from 0 to 1. |
| `recordWebVitals` | `true` | LCP, CLS, INP, FCP, TTFB and navigation timing. |
| `recordConsole` | `true` | Console errors as replayable events. |
| `recordNetwork` | `true` | `fetch` outcomes: status and timing. |
| `recordCanvas` | `false` | `<canvas>` contents. Expensive. |
| `sessionIdleTimeoutMs` | 30 min | A new session starts after this long without activity. |
| `maxSessionDurationMs` | 4 h | Recording stops after this; the account's limits also cap it on the server. |
| `flushIntervalMs` / `flushEventCount` / `flushMaxBytes` | 5 s / 200 / 512 KiB | When a batch is sent. |
| `onError` | none | Called for every batch permanently dropped. |
| `debug` | `false` | Verbose diagnostics in the console. |

The recorder also has `setAttributes()`, `addMarker()` (a custom marker on
the replay timeline), `pause()`, `resume()`, `flush()` and `stop()`.

## Multi-page sites and single-page applications

On a multi-page site, the same visit keeps one session across page loads: the
session id is kept in the browser until the visitor has been idle for
`sessionIdleTimeoutMs`. Every page load is a navigation on the replay timeline
and a page view in Web vitals.

In a single-page application, load the script once in the HTML shell. To see
client-side route changes on the timeline, add a marker from your router:

```js
router.afterEach((to) => recorder?.addMarker({ type: 'navigation', label: to.fullPath }));
```

Call `identify()` when the user logs in and `setAttributes()` when something
worth searching by changes, such as the account the user is looking at.

> [!NOTE]
> The SDK is distributed as the script above. A package for bundlers is not
> published on a public registry yet.

## Privacy

Masking happens **in the browser**, before any event leaves the page:

- with `balanced`, every input's value is replaced before it is recorded;
- with `strict`, all text on the page is masked too, and only the layout and
  interactions remain;
- query strings are removed from recorded URLs on the server before indexing;
- browser, operating system and device are derived on the server from the
  user agent, not trusted from the client.

Use `blockSelectors` for areas that must never be captured at all, such as a
payment form rendered by a third party.

## Content Security Policy

If your site sends a CSP, allow the script and the ingestion host:

```text
script-src  'self' https://nochaos.example.com;
connect-src 'self' https://ingest.nochaos.example.com;
```

## Replay

Every account records the **signals** of a session (vitals, errors, clicks,
navigations). Storing the DOM recording itself, which is what makes replay
possible, is the session replay module and can be off for an account; see
[Frontend](/frontend/web-vitals-and-sessions/#replay). A session is capped at 16 MiB
and 4 hours, and sessions are kept for 7 days.
