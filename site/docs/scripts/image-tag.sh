#!/usr/bin/env bash
# Tag of the docs image: a hash of everything that goes into it, so a commit
# that only touches the README or CI keeps the tag (no rebuild, no rollout).
set -euo pipefail
cd "$(dirname "$0")/.."
git ls-files -s -- Dockerfile nginx.conf security-headers.conf package.json package-lock.json build.mjs theme content \
  | sha256sum | cut -c1-16
