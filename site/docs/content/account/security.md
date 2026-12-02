---
title: Security and isolation
description: How data reaches the stores, how access is controlled, and what is not finished yet.
order: 6
---

## The stores

An installation serves one organization from one stack of stores:
VictoriaTraces, VictoriaLogs, VictoriaMetrics, ClickHouse, Grafana and Jaeger
UI. Only the tenant router writes into them, and only the API, the alert
evaluator and the metrics scraper read from them. Keep them on a private
network: nothing outside the platform needs to reach them.

## Ingestion

- Every request is authorized at the edge, before reaching the pipeline: the
  key, the account's status, the ingestion rate and the payload limits.
- The account and environment come from the key, never from the payload; the
  platform overwrites any `tenant.id` the data claims.
- Keys are stored as hashes.

## The portal

- Sessions are HTTP-only cookies with a sliding expiry and an absolute maximum
  of 30 days. Changing the password ends every session.
- Passwords are hashed with Argon2id. Login and password reset are rate
  limited, and responses do not reveal whether an account exists. There is no
  public sign-up: people join by invitation.
- **Two-factor authentication** (Settings, Security): a code from an
  authenticator app (TOTP) after the password, with 10 single-use recovery
  codes. The owner can require it for every member. Turning it on or off ends
  your other sessions, and a password reset does not skip it.
- **Audit log** (Settings, Audit log, owner and admin): sign-ins and failed
  sign-ins, members, keys, privacy rules, alert rules and channels, limit
  changes and account deletion, with who, when and from which address; kept
  400 days and exported as CSV. Secrets, keys and webhook addresses are never
  written to it.
- Plain HTTP is redirected to HTTPS, and browsers are told to use HTTPS only
  (HSTS).
- Roles are checked on the server for every request; see
  [Members and roles](/account/members-and-roles/).
- The portal sends a strict Content Security Policy (`script-src 'self'`) and
  treats every value that comes from telemetry (service names, attributes,
  event fields) as untrusted text.

## Known limitations

We prefer to say what is not done yet:

- Traffic between components is not encrypted by the platform: run them on
  a private network, with network policies on Kubernetes, rather than mutual
  TLS.
- Grafana and Jaeger are served from the portal's origin (with framing and
  sniffing protections), not from a separate domain.
- Session replay's player needs a more permissive image, style and font policy
  than the rest of the portal, because it renders the recorded site.
