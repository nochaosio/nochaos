---
title: Events
description: Explore your business events with facets and search, or query them with read-only SQL in your own ClickHouse.
order: 9
---

Events you send to [`/v1/events`](/send-data/events/) are stored in a
ClickHouse database that belongs to your account. The **Events** page has two
tabs.

## Event explorer

A live list of events with:

![Events › Explorer: volume by status, facets and the latest events.](/screens/events.webp)

- free-text search over the event body;
- facets by event type and by fields, with counts, that narrow the list as
  you click;
- a volume chart over the selected range;
- the full JSON of any event.

## SQL

Write ClickHouse SQL against the `oop.events` table. The connection is
**read-only**, queries time out after 30 seconds and return at most 1,000 rows.

| Column | Type |
|---|---|
| `timestamp` | When the event arrived |
| `environment` | Environment of the API key |
| `event_type` | From the `event_type` (or `type`) field |
| `body` | The whole JSON object |

Fields of the body are read with ClickHouse's JSON paths and a cast:

```sql
SELECT body.country::String AS country,
       count() AS orders,
       round(sum(body.amount::Float64), 2) AS revenue
FROM oop.events
WHERE event_type = 'checkout.completed'
GROUP BY country
ORDER BY revenue DESC
```

```sql
SELECT toStartOfMinute(timestamp) AS minute, count() AS failed
FROM oop.events
WHERE event_type = 'payment.failed'
GROUP BY minute
ORDER BY minute DESC
LIMIT 30
```

`DESCRIBE TABLE oop.events` shows the schema. Viewers can run queries too:
they cannot change anything.

## Dashboards and alerts

The same ClickHouse is a data source in your Grafana, so events can sit on a
dashboard next to metrics. To be alerted, create an [alert](/respond/alerts/)
of kind *events* on an event type and an optional search.

Events are kept for the [retention](/account/retention/) of your installation.
