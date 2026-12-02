---
title: Frontend
description: Core Web Vitals at p75 per page, every recorded visit searchable by user and attribute, and replay of the session itself.
order: 11
---

The Frontend screens are fed by the [browser SDK](/send-data/browser/).

## Web vitals

**Frontend › Web vitals** shows what your visitors experience over the
selected range, compared with the period before:

![Frontend › Web vitals: p75 of each vital with its rating.](/screens/web-vitals.webp)

- sessions, page views, sessions with errors and with rage clicks;
- **LCP, CLS, INP, FCP and TTFB at p75**, each rated *good*, *needs
  improvement* or *poor* against Google's thresholds, with the distribution;
- the trend of each vital over time;
- the **slowest pages**, ranked by their worst vital (as the Chrome UX Report
  does);
- browsers and devices.

Ratings are computed on the server from the measured values; the client does
not grade itself.

## Sessions

**Frontend › Sessions** lists every recorded visit. Search by user (id, email or
name), URL or [attribute](/send-data/browser/#options), and narrow with facets
by browser, operating system, device and country (each facet's counts ignore
its own selection, so you can see the alternatives), errors, rage clicks and
status. Every filter is in the URL, so a search can be shared.

![Frontend › Sessions: search, facets and every recorded visit.](/screens/sessions.webp)

## A session

Opening a session shows a timeline with markers by severity: errors, console
errors, failed requests (status 400 or above, or no response), navigations,
rage clicks (three clicks within a second in the same place) and dead clicks
(a click that changed nothing on the page within three seconds).

With replay, the visit plays back as it happened, with speed control, skipping
of idle time, jumping to the next marker and keyboard shortcuts. Next to the
player an inspector shows the markers, console, network requests, pages with
their vitals, custom events and the session's data.

### Share a replay

**Share** creates a public link to the replay that expires (up to 30 days).
The link hides the visitor's identity. Only a hash of its token is stored, so
a lost link cannot be recovered, only revoked.

## Replay

The signals of a session (vitals, errors, clicks, navigations) are always
kept. Storing the DOM recording, which is what makes replay possible, is the
session replay module and can be off for an account. Sessions are kept
for 7 days.

## Privacy

Inputs are masked in the browser by default, and `strict` mode masks all text.
A [data erasure request](/account/data-privacy/#erasure-requests) for a user's
email or id also deletes their sessions and recordings.
