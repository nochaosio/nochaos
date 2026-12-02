---
title: Synthetics
description: Check your sites, APIs, ports and DNS from the outside on a schedule, with uptime, response time by phase and certificate expiry.
order: 15
---

Telemetry from inside a service tells you how it behaves for the requests
that reach it. A probe answers the other question: **is it up for the
world?** The platform calls your endpoint on a schedule, records whether the
check passed, how long each phase took and, for TLS, when the certificate
expires. Find it under **Synthetics › Probes**.

## Probes

A probe is a target, a module (how to check it), an interval and a timeout.

| Field | Meaning |
|---|---|
| Target | An `https://` or `http://` URL, a `host:port`, a host to ping, or a name to resolve, depending on the module. |
| Module | How to check: see below. |
| Interval | From 30 seconds (the minimum is one of the account's limits) to 24 hours. |
| Timeout | From 1 to 60 seconds, shorter than the interval. |
| Environment, labels | To filter and group probes, for example `team=payments`. |

**Test** checks the target once before you save, without storing anything.
An account has as many probes as alert rules in its limits.

## Modules

A module is a prober and its options. Seven are built in:

| Module | Checks |
|---|---|
| `http_2xx` | An HTTP GET answers 2xx. |
| `http_post_2xx` | An HTTP POST answers 2xx. |
| `http_head` | An HTTP HEAD answers 2xx. |
| `tcp_connect` | A TCP port accepts connections. |
| `tls_connect` | A TCP port completes a TLS handshake. |
| `icmp` | The host answers ping. |
| `dns_a` | A name resolves to an A record. |

**Synthetics › Probe modules** creates your own, usually by duplicating a
built-in one: method, headers and body, accepted status codes, basic or
bearer authentication, a proxy, TLS rules, expressions the body or a header
must (or must not) match, a TCP dialogue of `send` and `expect` steps, or the
DNS server, record type and expected answer. Secrets you enter (passwords,
tokens) are never shown again.

## What you see

- **Probes**: every probe with its last 30 checks, uptime over 24 hours and 7
  days, p95 response time, last check and certificate expiry. Down probes come
  first, with their error. KPIs show probes down now, average uptime and
  certificates expiring within 21 days.
- **Probe page**: availability over the range, uptime over 24 hours, 7 days
  and 30 days, response time (p95 and average), where the time goes (DNS,
  connect, TLS, server time to first byte, transfer), incidents with their
  first error, and the log of checks. **Run now** checks at once; **Pause**
  stops the schedule.

Check results are kept for 31 days.

## Alerts

When you create a probe you can ask to be alerted after a number of failures
in a row. Any [alert rule](/respond/alerts/) of kind **Probe** can also watch
`failures` (failed checks in a row), `uptime` (percent over the window) or
`latency_p95`.

## Limits

- Checks run from one location. Several regions and private locations (inside
  your network) are not available yet.
- Probes reach public addresses only. To check an internal service, go
  through a public proxy of yours, set in the module.
- Browser and multi-step checks (log in, then check out) are not available
  yet.
