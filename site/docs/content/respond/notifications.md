---
title: Notifications
description: Send alerts to e-mail, Slack, Discord or any HTTPS endpoint, filtered by severity and environment, and mute a rule while you work on it.
order: 14
---

An [alert](/respond/alerts/) that nobody sees does not help. **Settings ›
Notifications** is where an account says who is told when an alert starts
firing and when it resolves.

## Channels

| Channel | What you enter | Good for |
|---|---|---|
| E-mail | One address | A person, or a team list your mail provider fans out. |
| Slack | An incoming webhook URL (`https://hooks.slack.com/services/...`) | A team channel. |
| Discord | A channel webhook URL (`https://discord.com/api/webhooks/...`) | A team channel. |
| Webhook | Any public `https://` URL | PagerDuty and Opsgenie through their webhook integrations, Microsoft Teams through a workflow, n8n, or your own service. |

Each channel has two filters:

- **Alerts to send**: every alert (info and above), warning and critical, or
  critical only.
- **Environment**: all environments, or one of them.

An alert goes to every enabled channel whose filters match it, or only to the
channels picked in the rule (**Notifications** card of the alert editor:
**Send to**). An account can have up to 20 channels; adding, changing and removing them needs the admin
role.

## What is sent

One message when the rule goes **firing** and one when it goes back to
**OK**. Each message carries the rule name, the value against the threshold
and window, the severity, the environment and a link to the alert.

In the rule's **Notifications** card you choose which states notify:

- **Firing** (always on by default).
- **No data**: the data the rule watched stopped arriving (a service went
  silent, a heartbeat job died). On by default for APM, heartbeat and probe
  rules. It is sent only when data was there before, never for a new rule.
- **Error**: the rule could not be evaluated. Off by default.
- **Remind while firing**: repeat the message every 15 minutes up to 7 days
  while the rule keeps firing.

A message that cannot be delivered is retried with growing pauses (1 minute up
to 12 hours). When the receiver refuses it for good (the webhook was deleted,
the mailbox does not exist), the channel shows **Failing** with the reason.

## Testing a channel

Saving a channel sends a test message right away, and **Test** sends another
one at any time. When the test fails, the page shows the receiver's own
answer, for example `slack answered 404: no_team`. Test e-mails are limited to
one per minute per channel.

## Webhook format

A webhook receives a JSON `POST`. Version 1 is stable: fields are only ever
added.

```json
{
  "version": 1,
  "source": "nochaos",
  "title": "Firing: checkout errors",
  "text": "Value 0.25, threshold > 0.05, window 5m.",
  "event": {
    "transition": "firing",
    "rule_id": "…",
    "rule_name": "checkout errors",
    "rule_kind": "apm",
    "severity": "critical",
    "environment": "production",
    "op": ">",
    "threshold": 0.05,
    "window_s": 300,
    "value": 0.25,
    "at": "2026-11-08T22:00:00Z",
    "link": "https://nochaos.example.com/alerts/…"
  }
}
```

`transition` is `firing`, `resolved` or `test`. To authenticate the request
on your side, put a secret token in the URL's query string: the whole URL is
stored encrypted and only its host and the end of its path are shown again.
Webhook URLs must point to a public address; internal or private addresses
are refused.

## Muting an alert

During a deploy or a maintenance window, open the alert and pick **Mute
notifications** for 1 hour, 4 hours, 24 hours or 7 days (the API accepts 1
minute up to 30 days). A muted rule keeps being evaluated and keeps its
history; only the messages are held back. **Unmute** ends it early. If the
alert is still firing when the mute ends, you get its resolved message as
usual.

Muting is different from disabling a rule: a **disabled** rule is not
evaluated at all. Members, admins and the owner can mute; the Alerts list has
**Muted** and **Disabled** filters.

## Security

Webhook URLs and e-mail addresses are stored encrypted and never returned by
the API. Slack and Discord channels accept only those providers' webhook
addresses. Text from your telemetry cannot mention people: Slack text is
escaped and Discord messages are sent with mentions turned off.
