---
title: Metrics and dashboards
description: Query every metric with PromQL or MetricsQL, and use it in native dashboards or in your account's Grafana.
order: 8
---

## Metrics explorer

**Metrics › Metrics explorer** queries your account's VictoriaMetrics with
PromQL, or MetricsQL, its superset. OpenTelemetry metric names are converted to
the Prometheus style: dots become underscores and the unit is appended, so
`http.server.request.duration` (seconds, histogram) becomes
`http_server_request_duration_seconds_bucket` and friends.

![Metrics › Metrics explorer: PromQL / MetricsQL over your VictoriaMetrics.](/screens/metrics.webp)

```text
sum by (service_name) (rate(http_server_request_duration_seconds_count[5m]))
```

```text
histogram_quantile(0.95, sum by (le, service_name) (rate(http_server_request_duration_seconds_bucket[5m])))
```

## RED metrics from spans

The platform derives RED metrics from your spans and stores them next to your
own, so you can chart and alert on them even for services that export no
metrics:

| Metric | What |
|---|---|
| `oop_red_calls_total` | Span count per service, span name, span kind and status code |
| `oop_red_duration_milliseconds_bucket` | Span duration, as a high-resolution histogram (`vmrange` buckets) |

These series are **deltas**: each sample holds only the spans of its own
interval. Sum them over time instead of using `rate()`:

```text
sum by (service_name) (sum_over_time(oop_red_calls_total[1m])) / 60
```

```text
histogram_quantile(0.95, sum by (vmrange, service_name) (sum_over_time(oop_red_duration_milliseconds_bucket{span_kind="SPAN_KIND_SERVER"}[5m])))
```

## Dashboards

Native dashboards have their own section in the menu: see
[Dashboards](/dashboards/dashboards/). Panels there take any PromQL from this
page, next to panels over logs and business events.

The dashboards provisioned for every account (such as *RED by service*) are
listed there too and open in your account's own Grafana, embedded in the
portal with your portal session (viewers get Grafana's viewer role, every
other role can edit). You can still build dashboards in Grafana if you
prefer it.

Data sources are provisioned by the platform and point at your account's
VictoriaMetrics, VictoriaLogs, VictoriaTraces and ClickHouse; you cannot point
them elsewhere.

## Limits

Metrics are counted by **active series**, not bytes, with one data point per
series per minute (60-second resolution). Samples sent more often are
deduplicated to one per minute. Each account has a number of active series; new
series beyond it may be dropped. Metrics are kept for the [retention](/account/retention/) of your
installation (30 days by default).

To keep the series count down, avoid attributes with unbounded values on
metrics: user ids, request ids, full URLs.
