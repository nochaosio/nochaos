# ADR 0001: open core, one code base

Status: accepted (2026-11-24)

## Context

The platform is private and runs as a managed service. We want people to
self-host it, and we want to keep offering the managed service.

## Decision

- The platform and the official plugins are open source under **AGPL-3.0**:
  whoever offers them as a service contributes changes back.
- The plugin SDK is **Apache-2.0**, so a plugin can carry any license.
- Installation recipes and the tools catalog are **Apache-2.0**.
- What only the managed service needs (billing, provisioning, multi-tenant
  operation, enterprise-only features) is private and plugs into the public
  code. **There is one code base for the product, never a fork.**
- Contributions are signed off (Developer Certificate of Origin).

## Consequences

- A self-hosted install runs the same code as the cloud.
- A feature a self-hosted user would miss does not belong in the private
  repository.
- Before this repository becomes public its history is scanned for secrets,
  or it is published with a fresh history.
