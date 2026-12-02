# dashboards
Native dashboards (main menu > Dashboards, platform docs/dashboards.md): the simple query language over logs, spans and events with exact numbers (math between aggregations, rate(), lists of rows), the dashboard API (CRUD, search, validation, isolation), the demo's three boards with every panel answering, and the screens at desktop and phone width.

## What it sends

13 business events of the run (10 orders of 10..100 in BR and US with 7 distinct order ids, 3 refunds whose title contains "TIMEOUT") 15 logs of one service (6 ERROR mentioning a timeout, 9 INFO) and 12 server spans of the same service (100..1200 ms, 3 errors, two routes).

## What it checks

- Events: `count()`, `sum/avg/min/max/uniq` (550, 55, 10, 100, 7), `p50/p95`, `AS`, `BY country` sorted, numeric comparison, `IN`, `~` case-insensitive, `OR`/`NOT`/parentheses, `TIMESERIES` per group summing to the total, a bad query answering 400 with the reason, an injection attempt that is only a value.
- Logs: count of the service, `BY level` (6/9), `message ~`, `NOT IN` with `TIMESERIES`.
- Spans: count, duration in milliseconds (sum 7800, max 1200), `error = true` (3), `duration > 600 AND kind = 'server'` (6), `BY http.route` (6/6).
- Math and rows: `sum(duration) / count()` (650), events ticket by country (75/25), `rate(count(), 1 minute)` (10/60 over 1 h), division by zero empty, span and log lists (`*` columns), a list refuses `BY`; new panel kinds accepted, a list panel needs rows.
- API: create, 409 on a repeated title, a broken panel refused on save, search by tag with sources, update, another account cannot read it.
- Demo: Business overview, Logs health and Service health (PromQL) exist and every panel returns data; the demo cannot create boards.
- Screens: list and board at 1440 and 390 px (no JavaScript errors, no failed API calls, no horizontal scroll), search narrowing the list, the demo's Business overview.

Everything it creates (the API key, the dashboard) is deleted at the end; the sent events and logs carry the run id.
