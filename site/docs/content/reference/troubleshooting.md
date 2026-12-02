---
title: Troubleshooting
description: The problems people actually run into when sending telemetry, and how to fix each one.
order: 3
---

## Nothing arrives

1. **Check the endpoint is reachable** from where your service runs:

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' -d '{}' \
     https://ingest.nochaos.io/v1/traces
   ```

   `401` means the endpoint is reachable. A timeout means a firewall or proxy
   in between.

2. **Check the protocol.** Several SDKs default to gRPC. The endpoint accepts
   it, but a proxy or firewall in between that does not pass HTTP/2 can refuse
   it. If gRPC fails, set `OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf`; see
   [the protocol notes](/send-data/endpoints/#protocol-otlp-http-or-grpc).

3. **Check the exporter's logs.** A `401` or `403` there names the problem; see
   [Ingestion responses](/reference/ingestion-responses/).

4. **Check the environment picker.** Data goes to the environment of the key.
   A key from `dev` sends to `dev`, even from a production server.

5. **Look at Usage.** If bytes are admitted but a screen is empty,
   the data is arriving; the issue is in what the screen expects (see below).

## telemetrygen says it sent, nothing shows up

`telemetrygen` exits successfully even when every export failed. Use
`--otlp-http` with the port (`ingest.nochaos.example.com:443`) and read its log
lines for `403` or `401`.

## Logs, traces or events get 429


## The service does not show up in APM

APM is computed from **server** and **consumer** spans. A service that only
makes outgoing calls (a batch job, a CLI) has no server spans, so it shows up
on the service map as a caller but not in the Services table. Its traces are
still in **Traces**.

## Traces from different requests are merged

Seen with Python services behind uvicorn without its optional dependencies:
the pure-Python HTTP parser drops the trace context after an `h2c` upgrade
(which Java's HTTP client sends), and the next requests reuse a stale context.
Install `uvicorn[standard]`.

## Traces stop at a service boundary

The trace context did not cross. Check that both sides use the `tracecontext`
propagator (the default) and that no proxy strips the `traceparent` header.

## Node.js with ES modules: no spans

With `"type": "module"`, `--require` does not instrument ESM imports. Start with
`--import @opentelemetry/auto-instrumentations-node/register`, load `ioredis`
and `pino` with `createRequire`, and on Fastify 5 register `@fastify/otel`.

## A host shows 0 CPUs

Enable `system.cpu.logical.count` in the `hostmetrics` cpu scraper; it is off
by default. See [Hosts](/send-data/hosts/#why-these-settings).

## Kubernetes nodes without CPU or memory

The node agent cannot read the kubelet's metrics. Kubelet serving certificates
are often self-signed without an IP SAN: set
`kubeletstats: { insecure_skip_verify: true }`. Also check the DaemonSet
tolerates the taints of every node pool.

## Metrics are missing or flat

- New series beyond the account's active series may be dropped. Check
  [Schema changes](/account/schema-changes/) for a cardinality jump.
- Samples are kept at one per minute; a counter sent every 10 seconds still
  shows one point per minute.
- The collector logs `429` for metrics: the organization sends more points
  per minute than the installation's limit for active series. Scrapers with a 10-second default (kubeletstats, hostmetrics,
  docker_stats, k8s_cluster, Prometheus jobs) spend it six times faster than
  the data is stored: set `collection_interval: 60s` / `scrape_interval: 60s`.

## Deployments is empty

Set `service.version` on your services. Without it, there is no version to
compare.

## Browser: no sessions

- The script must load before your own scripts.
- If your site sends a Content Security Policy, allow
  `https://nochaos.example.com` in `script-src` and `https://ingest.nochaos.example.com`
  in `connect-src`.
- With `sampleRate` below 1, some visitors are not recorded by design.
- Turn on `debug: true` and look at the console.

## A heartbeat never fires

A heartbeat that was never pinged is in **No data** and does not fire. Check
the job's `curl` gets `200`, not `404` (a typo in the token).
