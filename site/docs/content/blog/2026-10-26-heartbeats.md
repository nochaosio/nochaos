---
title: "Heartbeats: alerts for the jobs that fail silently"
description: A dead man's switch for crons, backups and consumers. The job pings a URL; the alert fires when it stops.
date: 2026-10-26
author: nochaos team
---

Some of the worst incidents produce no telemetry at all. The nightly backup
whose cron was removed in a refactor. The queue consumer stuck on a lock.
The report job that stopped being scheduled after a node was replaced. Nothing
errors, nothing gets slow: there is just nothing.

Alerts on telemetry cannot see that, because they look at what arrives.
**Heartbeats** look at what stops arriving.

## How it works

Create a heartbeat on the new **Heartbeats** page, give it a name and the
longest silence that is still normal, and add one line to your job:

```bash
curl -fsS -X POST https://nochaos.example.com/api/heartbeats/<token>/ping
```

When the silence grows past the window, the heartbeat fires like any other
alert, with severity, history and the same place in the portal.

## Small decisions that matter

- **The URL is the credential.** Each heartbeat gets its own `hb_` token, which
  can only ping that one heartbeat. It can live in a crontab or a CI file
  without exposing an API key.
- **Typos fail loudly.** An unknown token answers `404`, so `curl -f` makes the
  job fail instead of quietly never arming the alert.
- **Never-pinged is not firing.** A new heartbeat waits in *No data* until its
  first ping. You can create heartbeats before the job is deployed.

Read the details in [Heartbeats](/reliability/heartbeats/).
