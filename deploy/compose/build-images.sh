#!/usr/bin/env bash
# build-images.sh: builds the nochaos images from this checkout
# and tags them with the names compose.yaml pulls, so `docker compose up`
# finds them locally. Needed while the images are not published.
#
#   ./build-images.sh             # STREAM=1 also builds flink-jobs
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
src="$(cd "${NOCHAOS:-$here/../..}" && pwd)"
[ -f "$here/.env" ] && set -a && . "$here/.env" && set +a
registry="${NOCHAOS_REGISTRY:-ghcr.io/nochaosio/nochaos}"
version="${NOCHAOS_VERSION:-0.0.2}"
export BUILDX_NO_DEFAULT_ATTESTATIONS=1

build() { # name context [dockerfile]
  local tag="$registry/$1:$version"
  echo "building $tag"
  docker build -q -t "$tag" ${3:+-f "$src/$3"} "$src/$2" >/dev/null
}
build services  apps/services
build portal    apps            apps/portal/Dockerfile
build grafana   infra/images/grafana
build jaeger-ui infra/images/jaeger-ui
[ "${STREAM:-0}" = 1 ] && build flink-jobs apps/flink-jobs # compose.stream.yaml
echo "done: docker compose up -d"
