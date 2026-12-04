# Alert notifications

An alert nobody hears about is worth nothing. Each account sets up **channels**
(Settings, Notifications) and the platform posts to them when an alert starts
firing and when it resolves, when its data stops coming in, optionally when it
cannot be evaluated, and as a reminder while it keeps firing. Each rule picks
which of these it sends and to which channels (alert editor, "4. Notifications").

Channels today: **e-mail** (kind `email`), **Slack** and **Discord** incoming
webhooks, and a **generic HTTPS webhook** (kind `webhook`) for any receiver that takes a JSON POST:
PagerDuty and Opsgenie through their webhook integrations, Microsoft Teams
through a workflow, n8n or the account's own service. Next in line: signed
webhooks (HMAC header), Telegram.

### E-mail channels

One address per channel (a person or a team list), sealed in `url_enc` like a
webhook URL and shown masked (`o…@example.com`). The alerter sends through the
platform's SMTP relay (`SMTP_ADDR`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`,
the same variables as the API, read by `internal/mail.FromEnv`). Without
`SMTP_ADDR` the API refuses to create e-mail channels (503) and the alerter
cannot deliver them. An SMTP 5xx reply (mailbox does not exist) is a permanent
failure; anything else is retried with the usual backoff. The test button
sends at most one e-mail per channel per minute (429 otherwise), so it cannot
be used to mail strangers in bulk through the platform's relay.

### Muting a rule

During a deploy or maintenance a member can mute a rule for 1 minute up to
30 days (portal: alert page, "Mute notifications"; API:
`POST /api/alerts/{id}/mute` with `{"minutes": 60}` or `{"until": "<RFC 3339>"}`,
`DELETE /api/alerts/{id}/mute` to lift it). A muted rule keeps evaluating and
recording its history; only the outbox rows are skipped while
`alert_rules.muted_until` is in the future (checked inside the same
transaction as the state change). A rule that is still firing when the mute
ends sends its "resolved" message normally. Disabling a rule is different:
a disabled rule is not evaluated at all.

### Generic webhook body (version 1)

Fields are only ever added to version 1:

```json
{
  "version": 1,
  "source": "nochaos",
  "title": "Firing: checkout errors",
  "text": "Value 0.25, threshold > 0.05, window 5m.",
  "event": {
    "transition": "firing", "rule_id": "…", "rule_name": "checkout errors",
    "rule_kind": "apm", "severity": "critical", "environment": "production",
    "op": ">", "threshold": 0.05, "window_s": 300, "value": 0.25,
    "at": "2026-11-08T22:00:00Z", "link": "https://nochaos.io/alerts/…"
  }
}
```

`transition` is `firing`, `resolved` or `test`, and since migration 042 also
`nodata`, `error` and `still_firing` (see below). A `still_firing` event adds
`"since"` (RFC 3339, when the rule started firing); `nodata` and `error` carry
no `value`. Both are additive: a receiver written for the first three values
keeps working if it treats an unknown transition like `firing`. Authenticate
the receiver with a secret token in the URL (the query string is allowed and
stored encrypted with the rest of the URL).

## What is sent

| Transition | When | Message |
| --- | --- | --- |
| `firing` | the rule goes to firing (after `for_s` pending), if it notifies `firing` | "Firing: <rule>", value, threshold, window, severity, environment, link to the rule |
| `still_firing` | the rule is still firing `renotify_every_s` after the last message about it (or after it started firing) | "Still firing: <rule>", "Firing for 2h 30m.", value |
| `nodata` | data stops coming in a rule that had it (ok or pending to nodata), if it notifies `nodata` | "No data: <rule>", "No data in the last 5m: the source stopped reporting." |
| `error` | the evaluation fails (query error, backend down, SLO deleted), if it notifies `error` | "Cannot evaluate: <rule>", the error |
| `resolved` | back to ok from firing (if it notifies `firing`), or from a `nodata` or `error` that was announced | "Resolved: <rule>", same fields as firing |
| `test` | "Send test" in the portal, and right after a channel is added | "Test notification from nochaos" |

Heartbeats, synthetic probes and SLOs are alert rules too (kinds `heartbeat`,
`probe` and `slo`), so a missed ping, a failing probe or a fast SLO burn
notifies the same way.

Pending never notifies. A firing rule that stops getting data keeps firing
(alerts.Next), so a silent service never "resolves" by itself, and it gets
no separate `nodata` message: the incident is already open.

### Which states notify (`notify_on`)

Each rule has `notify_on`, a non-empty subset of `firing`, `nodata` and
`error`. Without one (NULL in `alert_rules.notify_on`) the rule follows the
default of its kind:

| Kinds | Default |
| --- | --- |
| `apm`, `heartbeat`, `probe` | `firing`, `nodata` |
| `metrics`, `logs`, `events`, `rum`, `llm`, `slo` | `firing` |

Silence is the incident for the first group: a service that stops serving
(its error rate or latency has no series), a probe that stops running. For
the others an empty result is normal (a PromQL expression with no series, a
page without visits), so no data stays quiet unless the rule asks for it.

**Existing rules.** Migration 042 leaves `notify_on` NULL, so rules created
before it follow these defaults: apm, heartbeat and probe rules start
announcing `nodata`, the others behave exactly as before (firing and
resolved). This is deliberate, it is the gap issue #94 closes. A heartbeat
that never pinged, a probe that never ran, a new or just edited rule is not
announced: `nodata` is sent only when the previous evaluation had data (ok or
pending), never on a rule's first evaluation (alerts.Notification).
`error` is opt-in for every kind: a flapping backend should not page anyone by
default, and the alert page already shows the error.

The API always answers with the effective list (the default filled in); the
portal sends it back on save, which then stores it explicitly.

### Reminders (`renotify_every_s`)

`renotify_every_s` is 0 (never, the default) or 900 (15 minutes) to 604800
(7 days). While the rule keeps firing and notifies `firing`, the evaluator
enqueues `still_firing` once `now - last_notified_at >= renotify_every_s`
(`alert_states.last_notified_at`, set whenever a firing, nodata, error or
reminder message is queued and cleared back in ok; for a rule that was
already firing before 042 the reminder counts from when it started firing).
A rule firing for 2 hours with `renotify_every_s = 3600` sends the firing
message and 2 reminders. While muted no reminder is sent and
`last_notified_at` does not move, so the first evaluation after the mute ends
sends one if it is due.

### Channels of a rule (`channel_ids`)

`channel_ids` is the list of channels the rule notifies. Empty (NULL) means
every channel of the account, as before 042. A channel still applies its own
filters on top: it receives the alerts whose severity is at least its
`min_severity` (`info` sends everything, `critical` only critical) and whose
environment matches its `environment` (empty = all; a rule over all
environments goes to every channel). So a warning routed to the pager channel
whose minimum is critical reaches nobody there.

Channels must belong to the account (400 otherwise), at most 20 per rule.
Deleting a channel removes it from the rules routed to it; a rule whose last
routed channel is deleted goes back to every channel (NULL), so deleting a
channel never silences an alert. A disabled channel in the list just
receives nothing while disabled.

### SLO burn-rate alerts (kind `slo`)

`config.slo` is the SLO id, `config.metric` is `page` (the fast alerts: 2% of
the budget in 1 hour, 5% in 6 hours) or `ticket` (10% in 1 day or 3 days).
The alerter evaluates the SLO with the same queries and multiwindow math as
the SLO pages (`api.SLOAlerts` over `evaluateSLO`, internal/api/slo_eval.go):
the value is, among the burn-rate alerts of that severity, the worst
`min(long burn, short burn) / threshold`. An alert of the SLO page fires
exactly when this reaches 1, so the rule's comparison is fixed to `>= 1`
(op and threshold are ignored on input) and `window_s` does not apply. The
message names the alert and its windows ("Burn rate 28.8 over 1h and 20 over
5m; the page_fast alert fires at 14.4."). No traffic in the SLO window is
`nodata`; a deleted SLO is `error`. The rule resolves when the burn stops.
The rule needs the slo module as well as alerts.

On an SLO page, "Notify when it breaches" creates a critical `page` rule for
it (environment kept when the account has an environment of that name) and
opens it, so the channels and reminders can be set.

## How it works

```
alerter cycle ── alerts.Store.Save ──┬─ alert_states / alert_history
                  (one transaction)  └─ notification_outbox (one row per matching channel)

alerter notify.Worker ── every 5 s ── claim due rows (FOR UPDATE SKIP LOCKED, 2 min lease)
                                       ├─ 2xx: sent_at
                                       ├─ 5xx, 429, network: retry after 1 m, 5 m, 15 m, 1 h, 3 h, 12 h (or Retry-After)
                                       └─ other 4xx, or retries exhausted: failed_at; the channel shows last_error
```

- **Outbox in the same transaction** as the state change: an alerter restart
  loses nothing. Delivery is at least once: only a message whose send outcome
  was lost (crash between the provider's 200 and the UPDATE) is sent twice.
- Several alerter replicas can run the worker: the claim uses SKIP LOCKED.
  A claimed batch is sent 10 messages at a time, each for at most 10 s, and
  no send starts within 20 s of the lease's end, so a batch always finishes
  inside its lease. The outcome is written only while the row still belongs
  to that claim (same attempt count).
- The outbox keeps the rule as it was at the transition (`payload`), so an
  edited or deleted rule still reads right. Deleting a channel drops its
  pending messages (ON DELETE CASCADE). Sent and failed rows are pruned after
  7 days.
- Metric: `oop_notifications_total{outcome=sent|retry|failed|test_sent|test_failed, kind}`
  on the alerter (and the API for tests).

## Security

- **The webhook URL is the credential** of the customer's Slack or Discord
  channel. It is stored encrypted with AES-256-GCM (`url_enc`), with the tenant
  and the kind as additional data, so a ciphertext copied to another row does
  not open. The API never returns it; the portal shows `url_hint` (host and the
  last 4 characters).
- The key is `NOTIFY_KEY` (64 hex characters), read by the API and the
  alerter. `make dev` sets a dev-only key in `dev/compose.yaml`
  (`OOP_DEV_NOTIFY_KEY` overrides it). The `nochaos-platform` Helm chart of
  The `nochaos` chart (nochaos-helm-charts) takes `secrets.notifyKey` (key `notify-key` of the chart's
  Secret) and generates a random one on install when it is empty, kept on
  upgrades. Without it the API refuses to create
  channels (503) and the alerter does not deliver. **Changing the key makes the
  saved channels unreadable**: customers have to add them again.
- **Slack and Discord: no SSRF surface.** Those channels accept only
  `https://hooks.slack.com/services/...` or
  `https://discord.com/api/webhooks/<id>/<token>` (and discordapp.com, ptb.,
  canary.), no port, query or credentials. The HTTP client never follows
  redirects and times out in 5 s.
- **Generic webhooks: public addresses only.** The URL must be https with a
  public host name (no `localhost`, single-label names, `.svc`,
  `.cluster.local`, `.internal`, `.local`) and no private, loopback,
  link-local (cloud metadata), CGNAT or multicast IP literal. The check is
  repeated when connecting (`publicDial` in `internal/notify/webhook.go`):
  the host is resolved and only a public address is dialed, so a DNS answer
  that changes after validation (rebinding) cannot reach the cluster. No
  redirects, no proxy, 5 s timeout.
- Customer text cannot ping people: Slack text is escaped (`& < >`), Discord
  messages go with `allowed_mentions: {parse: []}`.
- Creating, changing, deleting and testing channels needs the admin role;
  members and viewers can see them.

## API

| Method and path | Role | |
| --- | --- | --- |
| `GET /api/notification-channels` | viewer | list (never the URL) |
| `POST /api/notification-channels` | admin | `{kind, name, url, min_severity, environment, enabled}` |
| `PUT /api/notification-channels/{id}` | admin | same; `url` empty keeps the stored one; the kind is fixed |
| `DELETE /api/notification-channels/{id}` | admin | |
| `POST /api/notification-channels/{id}/test` | admin | sends now; 200 `{ok:true}` or 422 `{ok:false, error}` (not 502: Cloudflare replaces a 502's body) |

At most 20 channels per account; names are unique per account.

Alert rules (`POST /api/alerts`, `PUT /api/alerts/{id}`) take, next to the
condition: `notify_on` (array, optional), `renotify_every_s` (int, 0 = never)
and `channel_ids` (array of channel ids, empty = every channel). Reads always
return the three, with the defaults filled in.

## Not yet

- Grouping several rules that fire in the same minute.
- Signed webhooks and the other channel kinds above.
- An SLO "exhausted budget" alert (the SLO page shows it; slo rules watch the
  burn-rate alerts only).
