---
title: Environments and API keys
description: Keep dev, QA and production apart inside one account, and rotate ingestion keys without downtime.
order: 4
---

## Environments

**Settings › Environments** lists the environments of the account. Create one
per stage your software runs in: `dev`, `qa`, `staging`, `production`.
Environment names are lowercase letters, digits and dashes.

Each environment's data is separate: every screen has an environment picker,
alerts and SLOs belong to an environment, and the RED metrics, service map and
deployments are computed per environment.

The account's limits set how many environments you can have.

## API keys

**Settings › API keys** creates and revokes ingestion keys. A key:

![Settings › API keys: one environment per key.](/screens/api-keys.webp)

- belongs to **one environment**, set when it is created;
- is shown **once**, at creation; only a hash is stored;
- can only write telemetry, never read;
- stops working within seconds of being revoked.

There can be up to three active keys per environment.

### Rotate a key

1. Create a new key in the same environment.
2. Roll it out to your services or Collector.
3. Once every sender uses the new key, revoke the old one.

### Where to keep keys

In a secret manager or a Kubernetes `Secret`, injected as
`OTEL_EXPORTER_OTLP_HEADERS` or as an environment variable read by the
Collector (`${env:NOCHAOS_TOKEN}`). Never commit a key to a repository.
The exception is the browser, where a key is public by design; see
[Browser (RUM)](/send-data/browser/#is-a-key-in-a-page-safe).
