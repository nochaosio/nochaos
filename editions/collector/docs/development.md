# Development

## Setup

You need Go (the version in [mise.toml](../mise.toml)), Docker, `make` and, for
Kubernetes tests, `kind` and `kubectl`. With [mise](https://mise.jdx.dev),
`mise install` sets up the exact versions.

```bash
make tools     # builds the pinned tools into .tools/
make check     # lint, unit tests, version checks
```

`go.work` ties the modules together for your editor. `internal/tools` is kept
out of it on purpose, so tool dependencies never leak into components.

## Tests

| Level | Command | Runs |
|---|---|---|
| Unit | `make test` | Every module with the race detector, including the lifecycle tests mdatagen generates |
| Lint | `make lint` | golangci-lint with the configuration in [.golangci.yml](../.golangci.yml) |
| Vulnerabilities | `make vuln` | govulncheck on every module and on the distribution binary |
| End to end, Compose | `make up smoke PROFILE=<profile>` | Sends telemetry and reads it back through Grafana |
| End to end, Kubernetes | `make kind-up kind-test PROFILE=<profile>` | The same checks on a kind cluster |

CI runs all of them, end to end for every profile on both Compose and kind.

## Writing a component

1. Create `processor/<name>processor` (or `extension/`, `receiver/`,
   `exporter/`, `connector/`) with a `go.mod` named
   `github.com/nochaosio/nochaos/editions/collector/processor/<name>processor`.
2. Write `metadata.yaml` (copy one from an existing component) and
   `generate.go`, then `make generate`. This creates `internal/metadata`, the
   lifecycle tests and `documentation.md`.
3. Write `config.go` with a `Validate` method, `factory.go` and the component.
   Put logic that does not need the collector API in `internal/<domain>` and
   test it there.
4. Add `testdata/config.yaml` and a `TestLoadConfig` covering the defaults,
   every option and every validation error.
5. Write `README.md` starting with the status markers, then: what it does,
   configuration table, an example, telemetry.
6. Add the module to the `components` set in `versions.yaml`, to `go.work`, to
   the distribution manifest (with a `replaces` line) and to the components
   table of the main README.
7. Add an entry to `CHANGELOG.md` under Unreleased.

A component should do one thing. If an upstream component can do it with
configuration, use configuration.

## Style

- Code should explain itself. Comments say why, never what; exported
  identifiers get a one-line doc comment.
- Errors are values: return them with context (`fmt.Errorf("rule %q: %w", ...)`),
  never log and continue silently.
- No global state. Everything a component needs comes through its factory.
- Tests are table-driven where cases share a shape, and use testify's
  `require` for preconditions and `assert` for checks.
- User-facing text (logs, errors, docs) is plain English in full sentences.

## Changing deployments

Edit the files in `deploy/config` once; Compose and Kubernetes both read them.
Run the end-to-end tests of the affected profiles on both. For a new image
version, update Compose and the Kubernetes manifests in the same commit.
