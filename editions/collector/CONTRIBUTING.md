# Contributing

Thanks for helping. nochaos is maintained by volunteers for small teams,
so the bar is simple: changes must be easy to understand, tested and
documented.

## Before you start

- **Bugs:** open an issue with the profile, the deployment (Compose or
  Kubernetes), the version and what you saw. Collector logs help.
- **Features:** open an issue first and describe the problem, not only the
  solution. A short discussion saves a long review.
- **Small fixes** (typos, docs, an obvious bug): send the pull request.

## Making a change

```bash
make tools
make check                         # lint, tests, version checks
make up smoke PROFILE=intermediate # when you touch deploy/ or a component
```

[docs/development.md](docs/development.md) covers the layout, writing a
component and the code style.

A pull request should:

- do one thing, explained in its description (what and why);
- include tests for new behavior and for the bug it fixes;
- update the docs and the component README when behavior or configuration
  changes;
- add a line to `CHANGELOG.md` under **Unreleased**, in the section that fits:
  Breaking changes, New components, Enhancements, Bug fixes;
- pass CI.

Commits are squashed on merge, so the pull request title becomes the commit
message: write it in the imperative ("Add phone detector for Portugal").

## Review

A maintainer reviews within a week. Reviews look at correctness first, then
whether the change fits the project, then style. Disagreement is fine;
explain your reasoning and we will find the simplest option together.

## Becoming a maintainer

Contributors with several merged pull requests and good reviews of others'
work are invited to become code owners of the components they know. See
[GOVERNANCE.md](GOVERNANCE.md).

## Conduct

Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

Contributions are licensed under the Apache License 2.0, the license of the
project. By sending a pull request you confirm you have the right to do so.
