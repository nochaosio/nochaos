---
title: Deployments
description: Every new service.version, how far it rolled out and whether it made any operation slower or more error-prone than the version before.
order: 4
---

**APM › Deployments** answers the question everyone asks after a release: *did
this make anything worse?*

## How a deployment is detected

A deployment is a new value of `service.version` on a service's spans. There is
nothing to send besides that attribute:

![APM › Deployments: every version, its rollout and its verdict.](/screens/deployments.webp)

```bash
export OTEL_RESOURCE_ATTRIBUTES="service.version=2026.10.3"
```

From then on the platform follows the rollout: the share of the service's
traffic served by the new version, minute by minute.

## The verdict

For every operation of the service, the new version is compared with the
previous one at **5, 15 and 30 minutes** after it appeared. Each operation gets
one of:

| Verdict | Meaning |
|---|---|
| Regression | Error rate or latency is worse, beyond noise. |
| Improvement | Better, beyond noise. |
| Neutral | No meaningful difference. |
| Inconclusive | Not enough traffic on one side to say. |

The baseline is the previous version **running at the same time** when both
serve traffic (a canary or a rolling update), or the previous version in the 30
minutes before the deployment when the switch was all at once. Comparing at the
same time removes the effect of traffic changing during the day.

## Tips

- Use a version that changes on every deploy: a release tag, a build number or
  the commit SHA.
- Canary releases give the most reliable verdicts, because both versions see
  the same traffic at the same time.
- Send a `deploy.finished` [event](/send-data/events/) from your pipeline if you
  also want deploys on event charts.
