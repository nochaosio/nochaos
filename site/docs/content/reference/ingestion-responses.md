---
title: Ingestion responses
description: Every status the ingestion endpoint can answer, what it means and what to do about it.
order: 2
---

Refusals come with a plain-text body that says why. OpenTelemetry SDKs and
the Collector log it at warning or error level, usually together with the
status code.

| Status | Body | Meaning | What to do |
|---|---|---|---|
| `200` | | Accepted. | |
| `401` | `missing or malformed ingestion token: use Authorization: Bearer oop_...` | No `Authorization` header, or not in the `Bearer <key>` form. | Check `OTEL_EXPORTER_OTLP_HEADERS`; the space after `Bearer` must be written `%20`. |
| `401` | `invalid or revoked ingestion token` | The key does not exist or was revoked. | Create a key on **Settings › API keys**. |
| `403` | `unknown ingestion path` | The path is not one of `/v1/traces`, `/v1/metrics`, `/v1/logs`, `/v1/events`, `/v1/rum/*`. | Set the base URL only; the SDK adds `/v1/...`. A doubled `/v1/v1/traces` lands here. |
| `403` | `confirm the account email: ingestion opens once the account is ready` | The owner has not confirmed the account email yet. | Confirm the email (the portal can resend the link). |
| `403` | `account is suspended: data sent now is refused, not stored, until the account is reactivated` | An admin of the installation suspended the account. | Ask the installation's admin. |
| `403` | `account was deleted: this key no longer ingests data` | The account was deleted. | |
| `403` | `events are not enabled for this account: enable them in the portal (Events page)` | Events storage is off. | Enable it on the Events page. |
| `403` | *(no body, not from the platform)* | Usually OTLP/gRPC refused by a proxy between your service and the platform that does not pass HTTP/2. | Use OTLP/HTTP, see [Ingestion endpoints](/send-data/endpoints/#protocol-otlp-http-or-grpc). |
| `400` | `Bad Request` | The payload could not be decoded as OTLP (or the events body as JSON). | Check the content type and the encoding. |
| `400` | `payload exceeds the ingestion limits (...)` | Too deeply nested values, too many attributes, or keys, values or log bodies over the limits the message lists. | Trim the attributes or bodies the message names. |
| `413` | | Request over 4 MiB. | Lower the batch size of your exporter. |
| `429` | `ingestion rate limit exceeded` | More requests per second than the installation allows per account (`RATE_LIMIT_RPS`). | Batch more per request; exporters retry after `Retry-After`. |
| `503` | `account state is loading, retry shortly` | The account was just created or changed. | Retry; it clears in seconds. |
| `503` | `authentication temporarily unavailable` | The authorization service cannot reach its state. | Retry; SDKs and the Collector do. |

## Retries

OTLP exporters retry `429` and `503` with backoff and respect
`Retry-After`. They do not retry `400`, `401`, `403` or `413`, which need a fix on
your side. If you send events with your own code, follow the same rule.
