---
title: Service map
description: Who calls whom, with rate, errors and latency on every edge, including databases, queues and external services.
order: 3
---

The **service map** draws your architecture from the traces themselves: every
service, every database, every queue topic and every external API one of your
services calls.

## What is on it

| Node | Detected from |
|---|---|
| Your services | `service.name` of server and consumer spans |
| Databases | `db.system.name` and `db.namespace` on client spans |
| Queues and topics | `messaging.destination.name` on producer spans |
| External services | `peer.service` or `server.address` on client spans with no matching server |

![The service map of the sample shop: services, databases, topics and external calls.](/screens/service-map.webp)

An edge joins a client span to the server span it caused. Each edge carries:

- requests per second;
- error rate;
- latency **as the caller saw it** and **as the callee measured it**. A large
  gap between the two is time spent on the network, in a proxy or in a
  connection pool.

Nodes and edges are colored by health: red when the error rate is 5% or more
or Apdex is below 0.7, amber from 1% or Apdex below 0.85.

## How it is computed

A streaming job reads every span as it arrives, pairs client and server spans
and keeps per-minute aggregates for each edge. The map therefore reflects the
traffic of the selected time range, not a static inventory. When the stream has
no data for a range, the map falls back to the dependency graph of the stored
traces.

## Make it accurate

- Set `peer.service` on client calls to third parties, so `api.stripe.com` and
  `hooks.stripe.com` become one node called `stripe`.
- Use current semantic convention names (`db.system.name`, `db.namespace`);
  the old ones are still recognized but show up on
  [Schema changes](/account/schema-changes/) as deprecated.
