# Changelog

All notable changes are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[docs/versioning.md](docs/versioning.md).

## Unreleased

### Changed

- The collector lives in `nochaos` (`editions/collector`): every module path
  moves from the old collector repository paths to
  `github.com/nochaosio/nochaos/editions/collector/...` (update imports and
  builder manifests), the image to `ghcr.io/nochaosio/nochaos/otelcol-oma`,
  and the components' internal telemetry scope names follow the module
  paths. The old repository no longer exists.

## 0.1.0 - 2026-11-17

First release.

### New components

- `processor/privacy`: masks or hashes e-mails, card numbers, phones, IPv4
  addresses, bearer tokens, CPF, CNPJ and custom patterns, and drops attributes
  by key.
- `processor/genaicost`: prices LLM calls from GenAI spans with a built-in list
  of public prices and custom prices.
- `extension/apikeyauth`: API keys for OTLP receivers, stored as SHA-256
  hashes, with per-key attributes and hot reload of the keys file.
- `cmd/omactl`: creates API keys and their keys file entries.

### Distribution

- `otelcol-oma` 0.1.0, built on collector core v0.165.0 / v1.71.0 and contrib
  v0.165.1.

### Deployments

- Profiles basic, intermediate and professional for Docker Compose and
  Kubernetes (Kustomize), sharing one set of configuration files.
- Grafana dashboards: Overview, APM, AI cost, Logs, HTTP checks, Pipeline
  health.
- Alert rules for services, HTTP checks, the pipeline and the stores.
- End-to-end checks for every profile on Docker Compose and kind.
