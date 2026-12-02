---
title: Ingestion endpoints
description: One host, one header, every signal. The URLs, protocols and limits of nochaos's ingestion.
order: 1
---

## The endpoint

Everything you send goes to one host:

![Get started shows the endpoint, the paths and the auth header of your account.](/screens/setup.webp)

```text
https://ingest.nochaos.example.com
```

with one header:

```text
Authorization: Bearer <YOUR_API_KEY>
```

The key decides the account and the [environment](/start/concepts/#environments)
the data belongs to.

## Paths

| Path | Signal | Format |
|---|---|---|
| `/v1/traces` | Traces | OTLP/HTTP, protobuf or JSON, or OTLP/gRPC |
| `/v1/metrics` | Metrics | OTLP/HTTP, protobuf or JSON, or OTLP/gRPC |
| `/v1/logs` | Logs | OTLP/HTTP, protobuf or JSON, or OTLP/gRPC |
| `/v1/events` | Events | Newline-delimited JSON (`application/x-ndjson`) |
| `/v1/rum/*` | Browser sessions | Sent by the [browser SDK](/send-data/browser/) |
| `https://nochaos.example.com/api/heartbeats/<token>/ping` | Heartbeats | Empty `POST` or `GET` (on the app host, see [Heartbeats](/reliability/heartbeats/)) |

OpenTelemetry SDKs and the Collector append `/v1/traces`, `/v1/metrics` and
`/v1/logs` to `OTEL_EXPORTER_OTLP_ENDPOINT` themselves, so you configure only
the base URL.

## Protocol: OTLP/HTTP or gRPC

The same host accepts **OTLP/HTTP** (`http/protobuf`) and **OTLP/gRPC** on
port 443, with the same key. **Settings › Get started** has an HTTP and a gRPC
tab for the SDK snippet.

We recommend OTLP/HTTP, which is what the snippets in these docs use: it works
through any proxy, load balancer or corporate firewall. gRPC needs HTTP/2 from
end to end, so a proxy between your service and the platform that does not
pass gRPC can refuse it (often with a `403` that is not from the platform).
Some tools, for example `telemetrygen`, exit with success even when every
export failed, so check their logs if you try gRPC.

Compression: gzip is accepted and recommended, on HTTP and gRPC. Both the SDKs
and the Collector compress by default on OTLP/HTTP.

## Limits per request

| Limit | Value |
|---|---|
| Request body | 4 MiB on the wire |



The SDKs and the Collector batch well below 4 MiB by default. If you raised
the batch size of a Collector, keep `send_batch_max_size` bounded.

## What the platform adds

Two resource attributes are set by the platform, not by you:

- `tenant.id`, your account;
- `deployment.environment.name`, the environment of the key.

They are used for routing and are not counted as billable bytes. Any value your
SDK sets for them is replaced.

## Responses

A request the platform accepts is answered like any OTLP receiver answers
(`200`). A refused request gets a plain-text reason, for example:

```text
HTTP/1.1 401 Unauthorized
missing or malformed ingestion token: use Authorization: Bearer oop_...
```

The full list, with what to do about each one, is in
[Ingestion responses](/reference/ingestion-responses/).

## Check from the command line

An empty request without a key must be refused with `401`. If you get that, the
endpoint is reachable from where you are:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  -H 'Content-Type: application/json' -d '{}' \
  https://ingest.nochaos.io/v1/traces
# 401
```

With your key, the same request is accepted:

```bash
curl -s -w '\n%{http_code}\n' -X POST \
  -H "Authorization: Bearer $NOCHAOS_TOKEN" \
  -H 'Content-Type: application/json' -d '{"resourceSpans":[]}' \
  https://ingest.nochaos.io/v1/traces
```
