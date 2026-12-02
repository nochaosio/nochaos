# Security

## Reporting a vulnerability

Do not open a public issue. Use GitHub's private vulnerability reporting:
**Security**, then **Report a vulnerability**, in this repository.

Include what is affected, how to reproduce it and the impact you expect. You
will get an answer within 5 working days. Fixes are released as a patch
version and credited in the changelog unless you prefer otherwise.

## Supported versions

The latest minor release receives security fixes.

## What we check

| Check | Where |
|---|---|
| Known vulnerabilities in our Go modules and in the collector binary | `make vuln` (govulncheck), on every pull request |
| HIGH and CRITICAL vulnerabilities with a fix, in every image the deployments run | Trivy, on every pull request and weekly |
| Dependency updates | Dependabot, weekly, for Go modules, images and actions |
| Static analysis | golangci-lint with gosec |

The collector image is built from source on Alpine with only
`ca-certificates`, runs as a non-root user with a read-only root filesystem on
Kubernetes.

## Third-party images

nochaos runs upstream images of Grafana, VictoriaMetrics, VictoriaLogs,
VictoriaTraces, vmalert, Alertmanager and Kafka, pinned to exact versions and
updated as soon as a release fixes a vulnerability. We do not rebuild them.

When a fixed upstream release does not exist yet, the finding is listed in the
weekly scan and in [docs/security-status.md](docs/security-status.md), with
whether it is reachable in our setup. At the time of the 0.1.0 release:

- the four VictoriaMetrics images and the collector have no known HIGH or
  CRITICAL vulnerabilities;
- Grafana 13.3.1 has findings in bundled datasource plugins;
- Alertmanager 0.35.0 has one in `golang.org/x/net`;
- Kafka 4.4.0 has findings in Alpine packages and bundled Java libraries.

Kafka is never exposed outside the deployment, and Grafana and Alertmanager
should only be reachable through an authenticated proxy.

## Hardening checklist

- Replace the demo API key and the default Grafana password.
- Use intermediate or professional for anything reachable from another
  network: basic has no authentication.
- Terminate TLS in front of the collector and Grafana.
- Turn on the privacy rules for the personal data your telemetry carries.
- Keep secrets out of `deploy/config`: the keys file holds hashes only, and
  Alertmanager credentials should be mounted files.
