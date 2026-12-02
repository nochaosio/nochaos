---
title: Concepts
description: Accounts, environments, API keys, members and signals. The handful of ideas everything else in the docs builds on.
order: 2
---

## Accounts

An **account** is your organization. An installation of nochaos serves one
account: its members, environments, keys, alerts and dashboards, and the stores
everything you send lands in (VictoriaTraces, VictoriaLogs and
VictoriaMetrics, ClickHouse for events, Grafana and Jaeger UI).

The first admin creates the account on the first run; everyone else joins by
invitation.

## Environments

An account holds one or more **environments**, such as `dev`, `qa` and
`production`. Data from different environments is kept apart inside the
account: every screen of the portal has an environment picker, and alerts can
target one environment.

![Settings › Environments: each API key sends to exactly one of them.](/screens/environments.webp)



## API keys

An **API key** (`oop_…`) authenticates ingestion. It is scoped to exactly one
environment: whatever you send with it is stored in that environment. That is
why your code never sets the environment itself: you deploy the same
application with a different key.

- Up to three active keys per environment, so you can rotate without downtime:
  create the new key, roll it out, revoke the old one.
- A key only writes. It cannot read data, change settings or see other
  environments, which is also why the [browser SDK](/send-data/browser/) can
  carry one in a public page.
- Revoking a key takes effect at the ingestion edge within seconds.

## Signals

| Signal | How it arrives | Where it is stored | Where you see it |
|---|---|---|---|
| Traces | OTLP `/v1/traces` or gRPC | VictoriaTraces | APM, Traces, Service map, Errors, Deployments, Failure patterns, SLOs |
| Metrics | OTLP `/v1/metrics` or gRPC | VictoriaMetrics | Metrics, Dashboards, Infrastructure, APM (RED from spans) |
| Logs | OTLP `/v1/logs` or gRPC | VictoriaLogs | Logs, Log patterns |
| Events | JSON lines on `/v1/events` | ClickHouse | Events |
| Sessions | Browser SDK on `/v1/rum/*` | Object storage and an index | Web vitals, Sessions |
| Heartbeats | A ping to a URL | The platform database | Heartbeats, Alerts |

## Members and roles

People join an account by invitation and get one of four roles: **owner**,
**admin**, **member** or **viewer**. Viewers read everything; members also
manage alerts, SLOs and sessions; admins manage keys, environments, members,
privacy and usage; the owner can also cancel or delete the account. Details
in [Members and roles](/account/members-and-roles/).

## Modules

The product is made of modules (APM, Infrastructure, Logs, Metrics, Events,
Alerts, SLOs, Frontend, Session replay). A module that is not available to your
account is hidden from the portal and its API answers `404`. Overview, Get
started, Environments, API keys, Data privacy, Members, Appearance and Usage are
always there.
