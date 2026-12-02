---
title: Heartbeats
description: A dead man's switch for cron jobs, backups and consumers. The job pings a URL on schedule and you are alerted when it goes silent.
order: 8
---

Most alerts look at telemetry that arrives. A heartbeat watches for telemetry
that **stops** arriving: your job pings a URL every time it runs, and the alert
fires when the pings stop. Use it for cron jobs, backups, queue consumers and
anything whose absence matters more than its output.

## Create one

On **Heartbeats**, choose **New heartbeat** and set:

| Field | Meaning |
|---|---|
| Slug | A name unique in the account, such as `nightly-backup`. |
| Window | The longest silence that is still normal. A job that runs every hour gets a window a bit above one hour. |
| For | Extra grace before firing, to absorb a slow run. |
| Severity, environment | As for any [alert](/respond/alerts/). |

The page then shows the command to add to your job.

## Ping it

```bash
curl -fsS -X POST https://nochaos.example.com/api/heartbeats/<token>/ping
```

- **The URL is the whole credential.** No API key, no body, no content type.
  The token (`hb_…`) can only ping this heartbeat, so it is fine in a crontab
  or a CI configuration.
- `GET` works too, for environments where only a plain `curl <url>` is
  possible.
- An unknown token answers `404`, so a typo makes the job fail loudly instead of
  never arming the alert. Keep `-f` in the `curl` command for that reason.
- Pings are rate limited per client IP (600 per minute).

### In a crontab

Ping only when the job succeeded:

```bash
0 3 * * * /usr/local/bin/backup.sh && curl -fsS -m 10 --retry 3 -X POST https://nochaos.example.com/api/heartbeats/<token>/ping >/dev/null
```

### In a Kubernetes CronJob

```yaml
containers:
  - name: job
    image: my-job:1.4.0
    command: ["/bin/sh", "-c"]
    args: ["run-job && wget -q -O /dev/null --post-data='' https://nochaos.example.com/api/heartbeats/$(HB_TOKEN)/ping"]
    env:
      - name: HB_TOKEN
        valueFrom: { secretKeyRef: { name: heartbeats, key: nightly-backup } }
```

## States

| State | When |
|---|---|
| No data | The heartbeat was never pinged. It does not fire, so you can create heartbeats before the job is deployed. |
| OK | The last ping is within the window. The first ping arms the heartbeat. |
| Firing | The silence exceeded the window plus the grace. |

The value shown for a heartbeat is the current silence in seconds.

## Limits and lifecycle

A heartbeat is an alert rule of its own kind: it counts against your account's
alert rule limit and shares the alert history. Renaming the slug keeps the
history. Deleting the heartbeat deletes its token at once; a job still pinging
it starts getting `404`.
