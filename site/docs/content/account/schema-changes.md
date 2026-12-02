---
title: Schema changes
description: The attributes of every span operation, metric and log scope, and every change to them, including semantic convention renames.
order: 12
---

Dashboards, alerts and queries depend on attribute names. When a library
upgrade renames `http.status_code` to `http.response.status_code`, or a
developer starts putting user ids in a metric label, something downstream
breaks quietly. **Telemetry › Schema changes** watches for that.

> Schema changes is **off by default** while it is being rolled out. Ask us to
> turn it on for your account; until then the menu item is hidden.

## What is tracked

For every span operation, metric and log scope, the platform keeps the set of
attributes it carries, their types and a cardinality estimate, and records
every change:

![Telemetry › Schema changes.](/screens/schema-changes.webp)

| Change | Example |
|---|---|
| Added attribute | `feature.flag` appears on `POST /orders` |
| Removed attribute | `db.statement` no longer sent |
| Type change | `http.response.status_code` sent as a string instead of an int |
| Semantic convention rename | `http.status_code` → `http.response.status_code` |
| Deprecated name | `db.system` still used where `db.system.name` is current |
| Cardinality jump | `user.id` on a metric, exploding the series count |

## Acknowledge

Each change can be **acknowledged** by a member once it is understood, so the
list keeps showing only what still needs attention.

## Why it matters for your bill

A cardinality jump on a metric creates new series, and metrics are counted by
active series. Catching it here is cheaper than finding it in the disk use of the stores.
