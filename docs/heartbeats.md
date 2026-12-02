# Heartbeats

Heartbeats invert alerting (the Opsgenie model): instead of the platform
querying telemetry, a job or service of the tenant pings a URL on schedule and
the alert fires when it goes silent. Typical uses: cron jobs, backups, queue
consumers, anything whose absence matters more than its output.

A heartbeat is an alert rule of kind `heartbeat`. Its slug (unique per
account) names the ping URL, its window is the expected maximum silence and
`for` adds grace. The comparison is derived, not user-set: the evaluated value
is the silence in seconds and the rule fires when it exceeds the window. The
rule shares everything else with normal alerts: severity, environment label,
enabled flag, the plan's rule limit, state machine, history and UI. Heartbeats
belong to the alerts module (`module.alerts`).

Creating a heartbeat mints its own ping token (`hb_…`, unique, stored with the
heartbeat): the URL is the whole credential, so a cron needs no API key, no
body and no content-type. The Heartbeats page shows the ready-to-paste command:

```sh
curl -fsS -X POST https://nochaos.io/api/heartbeats/<token>/ping
```

`GET` works too (for `curl` in restrictive crons). The token is a ping-only
capability (it cannot read or write anything else), which is why it may live
in crontabs and CI configs. The endpoint is rate limited per client IP
(600/min); an unknown token is 404, so a typo in the job fails loudly instead
of silently never arming the alert. Deleting the rule deletes the heartbeat
and its token stops working at once.

A heartbeat that never pinged is "No data": it does not fire before the job it
watches ran once (creating rules ahead of a deploy is safe). The first ping
arms it. The `heartbeats` table keeps one row per rule (slug, last ping);
renaming the slug keeps the history, deleting the rule deletes the heartbeat,
and the alerter evaluates silence from `last_ping_at` every cycle (60 s).
