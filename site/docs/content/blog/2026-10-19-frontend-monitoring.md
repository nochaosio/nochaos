---
title: Frontend monitoring comes to nochaos
description: Core Web Vitals from real visitors, searchable sessions, rage and dead clicks, and session replay, from one script tag.
date: 2026-10-19
author: nochaos team
---

APM tells you how your servers feel. Your users feel something else: the time
until the page is usable, the layout that jumps under their finger, the button
that does nothing. Starting today, nochaos measures that too.

## One script tag

```html
<script src="https://nochaos.example.com/sdk/nochaos.js"></script>
<script>
  Nochaos.init({ endpoint: 'https://ingest.nochaos.example.com', apiKey: '<YOUR_API_KEY>' });
</script>
```

It uses the same API key and the same ingestion host as your other signals.

## What you get

- **Web vitals**: LCP, CLS, INP, FCP and TTFB at p75, rated against Google's
  thresholds, with the slowest pages ranked by their worst vital.
- **Sessions**: every visit, searchable by user, URL and your own attributes,
  with facets for browser, OS, device and country.
- **Signals derived on the server**: JavaScript and network errors, rage clicks
  (three clicks in a second in one place) and dead clicks (a click that changes
  nothing).
- **Replay** of the visit, with a timeline of everything above.

## Privacy first

Inputs are masked in the browser before any event leaves the page, and a
stricter mode masks all text. Query strings are stripped from URLs, and a data
erasure request removes a person's sessions with everything else.

Start with [Browser (RUM)](/send-data/browser/) and
[Frontend](/frontend/web-vitals-and-sessions/).
