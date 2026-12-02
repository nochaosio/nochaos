---
title: SLOs
description: Availability and latency objectives per service or operation, with an error budget and multiwindow, multi-burn-rate states.
order: 6
---

A **service level objective** says what *good* means for a service, for
example *99.5% of checkout requests succeed over 30 days* or *95% of search
requests answer in under 300 ms*. **Reliability › SLOs** tracks each objective,
its error budget and how fast you are spending it.

## Create an SLO

Choose **New SLO** and set:

![Reliability › SLOs: objectives, error budget left and burn rates.](/screens/slos.webp)

| Field | Example |
|---|---|
| Service, and optionally an operation | `checkout`, `POST /orders` |
| Type | Availability (non-error spans) or latency (spans under a threshold) |
| Target | `99.5%` |
| Latency threshold (latency SLOs) | `300 ms` |
| Window | 7, 14, 28 or 30 days |

Before you save, the **preview** evaluates the definition over the history
already collected, so you see at once whether the target is realistic.

## Error budget

The budget is what the target allows to fail: at 99.5% over 30 days, 0.5% of
the requests. The SLO page shows how much of it is left, and a chart of good
and total events per minute.

## Burn-rate states

An SLO's state follows how fast the budget burns, not single bad minutes. It uses
the multiwindow, multi-burn-rate method from the Google SRE workbook: a fast
burn (the budget would be gone in about two days) is checked over a long and a
short window together, so it fires quickly but also stops quickly once the
problem is over; a slow burn is checked over longer windows.

Burn-rate states are shown on the SLO pages; they are not sent to
[notification channels](/respond/notifications/) yet. To be told, add an
[alert rule](/respond/alerts/) on the same signal, for example an APM
`error_rate` rule on the service.

## States

| State | Meaning |
|---|---|
| OK | The budget is being spent at a sustainable pace. |
| Warning | A slow burn: the budget will run out before the window ends if nothing changes. |
| Breaching | A fast burn: someone should look now. |
| Budget exhausted | Nothing left for the rest of the window. |
| No data | No traffic in the window. |

## No traffic is not green

Without traffic in the window, an SLO shows **No data** rather than a green
status. An objective nobody is exercising is not known to be met.
