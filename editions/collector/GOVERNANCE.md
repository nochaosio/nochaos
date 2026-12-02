# Governance

## Principles

- nochaos is and stays free software under the Apache License 2.0.
  There is no paid edition and no feature reserved for one.
- Decisions favour the small teams that run it: simple operations and low
  resource use win over features few people need.

## Roles

**Contributors** are everyone who opens an issue, reviews or sends a change.

**Code owners** own one or more components (listed in each `metadata.yaml`
and in [.github/CODEOWNERS](.github/CODEOWNERS)). They review and approve
changes to them.

**Maintainers** review and merge across the repository, cut releases and
decide on the roadmap.

| Maintainer | GitHub |
|---|---|
| apolzek | [@apolzek](https://github.com/apolzek) |

## Decisions

Most decisions happen in pull requests by lazy consensus: if nobody objects
within a week, the change goes in. Larger changes (a new profile, a new
store, a breaking configuration change) start as an issue labeled
`proposal` and need the approval of a majority of maintainers.

## Changes to roles

A contributor becomes code owner of a component after sustained, quality
contributions to it, on the proposal of a maintainer. Code owners become
maintainers by vote of the existing maintainers. Inactive owners (no activity
for six months) are moved to emeritus and can come back at any time.
