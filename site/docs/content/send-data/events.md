---
title: Events
description: Send business and deployment events as JSON lines. Every field is kept and queryable with SQL in your own ClickHouse.
order: 6
---

Events are things that happened, with whatever fields matter to you: an order
was paid, a user signed up, a deploy finished, a feature flag changed. They
are not spans or log lines; they are rows you will count, group and filter.

## Send events

`POST` newline-delimited JSON (one object per line) to `/v1/events`:

```bash
cat > events.ndjson <<'JSON'
{"event_type":"checkout.completed","amount":129.9,"items":3}
{"event_type":"user.signup","plan":"pro","country":"BR"}
JSON

curl https://ingest.nochaos.io/v1/events \
  -H "Authorization: Bearer <YOUR_API_KEY>" \
  -H "Content-Type: application/x-ndjson" \
  --data-binary @events.ndjson
```

- `event_type` becomes its own column (`type` is accepted too; an object with
  neither is stored as `event`). Use dotted names (`order.paid`,
  `deploy.finished`) so related events group together.
- The whole object is stored as JSON, so any field you add is queryable
  without declaring it first.
- The platform stamps each event with the time it arrived, the account and the
  environment of the key.

## From your code

Any HTTP client works. In Node.js:

```js
await fetch('https://ingest.nochaos.io/v1/events', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${process.env.NOCHAOS_TOKEN}`,
    'Content-Type': 'application/x-ndjson',
  },
  body: events.map((e) => JSON.stringify(e)).join('\n'),
});
```

Batch events instead of sending one request each, and keep a request under
4 MiB.

## Deploy markers from CI

```bash
printf '{"event_type":"deploy.finished","service":"checkout","version":"%s","commit":"%s"}\n' \
  "$VERSION" "$GITHUB_SHA" |
curl -fsS https://ingest.nochaos.io/v1/events \
  -H "Authorization: Bearer $NOCHAOS_TOKEN" \
  -H "Content-Type: application/x-ndjson" --data-binary @-
```

## Enable events first

Events are stored in a ClickHouse that belongs to your account. If the Events
page offers to enable them, do that first: until then ingestion answers `403`
with `events are not enabled for this account`.

## What you can do with them

Explore and chart events, run read-only SQL against them and alert on them;
see [Events](/explore/events/) and [Alerts](/respond/alerts/).

Events are stored in ClickHouse and kept for the [retention](/account/retention/) of your installation.
