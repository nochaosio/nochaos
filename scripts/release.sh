#!/usr/bin/env bash
# Cuts a release (docs/versioning.md): checks that main is clean and up to
# date and that every changed part has a new version, then tags and pushes.
# The release workflow builds the images and the GitHub release from the tag.
#
#   scripts/release.sh v0.0.1-beta.1
set -euo pipefail
cd "$(dirname "$0")/.."
tag="${1:?usage: scripts/release.sh vX.Y.Z[-beta.N]}"
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-(alpha|beta|rc)\.[0-9]+)?$ ]] || { echo "not a release tag: $tag" >&2; exit 2; }
[ "$(git branch --show-current)" = main ] || { echo "releases are cut from main" >&2; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "the working tree has changes" >&2; exit 1; }
git fetch -q origin main --tags
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || { echo "main is not origin/main: pull or push first" >&2; exit 1; }
git rev-parse -q --verify "refs/tags/$tag" >/dev/null && { echo "$tag already exists" >&2; exit 1; }
scripts/versions.py check
# deploy/ installs exactly this release: charts' appVersion and the Compose default.
app="$(scripts/versions.py app)"
[ "$app" = "${tag#v}" ] || { echo "deploy/ installs $app, not ${tag#v}: run scripts/versions.py app ${tag#v}, merge it, then release" >&2; exit 1; }
# The Go module's own tag on the same commit: Go finds a module in a
# subdirectory by <dir>/vX.Y.Z, so nochaos-cloud requires
# github.com/nochaosio/nochaos/apps/services vX.Y.Z instead of a pseudo-version.
module="apps/services/$tag"
git rev-parse -q --verify "refs/tags/$module" >/dev/null && { echo "$module already exists" >&2; exit 1; }
git tag -a "$tag" -m "nochaos $tag"
git tag -a "$module" -m "nochaos $tag, Go module apps/services"
git push -q --atomic origin "$tag" "$module"
echo "pushed $tag and $module: the release workflow builds the images and the GitHub release"
