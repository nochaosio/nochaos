#!/usr/bin/env bash
# Our images (oop/*) for a real cluster, tagged by content: the tag is a hash
# of the git trees the image is built from, so a commit that does not touch
# an image keeps its tag (no rebuild, no rollout). Used by CI (delivery.yml).
# The list matches infra/images/builds.yaml (make dev).
#
#   scripts/registry-images.sh tags            # "<name> <tag>" for HEAD of this checkout
#   scripts/registry-images.sh push [name...]  # build and push what the registry lacks
#
# push needs REGISTRY (host:port, plain HTTP), REGISTRY_USER and
# REGISTRY_PASSWORD. BUILDX=1 builds with docker buildx straight to the
# registry with a registry layer cache (CI); otherwise docker build + crane
# push (a workstation, no Docker daemon setting for an HTTP registry).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

# name | git paths the image is built from | build context | Dockerfile
IMAGES=(
  "services|apps/services|apps/services|apps/services/Dockerfile"
  "portal|apps/portal apps/sdk-browser|apps|apps/portal/Dockerfile"
  "flink-jobs|apps/flink-jobs|apps/flink-jobs|apps/flink-jobs/Dockerfile"
  "grafana|infra/images/grafana|infra/images/grafana|infra/images/grafana/Dockerfile"
  "jaeger-ui|infra/images/jaeger-ui|infra/images/jaeger-ui|infra/images/jaeger-ui/Dockerfile"
  # Telemetry Flow lab (module flow, apps/flow): engine/API/UI and the OTLP generator.
  # Only what goes into each image counts for its tag (docs and tests do not rebuild it).
  "flow|apps/flow/src apps/flow/public apps/flow/pom.xml apps/flow/Dockerfile|apps/flow|apps/flow/Dockerfile"
  "flow-generator|apps/flow/telemetrygen|apps/flow/telemetrygen|apps/flow/telemetrygen/Dockerfile"
)

tag_of() { # paths... -> 16 hex of the committed trees (HEAD)
  local p; for p in "$@"; do git rev-parse "HEAD:$p"; done | sha256sum | cut -c1-16
}

cmd="${1:-}"; shift || true
case "$cmd" in
  tags)
    for spec in "${IMAGES[@]}"; do
      IFS='|' read -r name paths _ _ <<<"$spec"
      # shellcheck disable=SC2086
      echo "$name $(tag_of $paths)"
    done
    ;;
  push)
    reg="${REGISTRY:?REGISTRY: host:port of the registry}"
    : "${REGISTRY_USER:?}" "${REGISTRY_PASSWORD:?}"
    command -v crane >/dev/null || { echo "crane not found" >&2; exit 1; }
    # Credentials in a throwaway config, read by crane and by buildx.
    DOCKER_CONFIG_ORIG="${DOCKER_CONFIG:-$HOME/.docker}"
    export DOCKER_CONFIG; DOCKER_CONFIG="$(mktemp -d)"
    tmp="$(mktemp -d)"; trap 'rm -rf "$DOCKER_CONFIG" "$tmp"' EXIT
    # buildx keeps its builders under the original config dir.
    [ -d "$DOCKER_CONFIG_ORIG/buildx" ] && ln -s "$DOCKER_CONFIG_ORIG/buildx" "$DOCKER_CONFIG/buildx"
    printf '%s' "$REGISTRY_PASSWORD" | crane auth login "$reg" -u "$REGISTRY_USER" --password-stdin --insecure >/dev/null
    for spec in "${IMAGES[@]}"; do
      IFS='|' read -r name paths ctx dockerfile <<<"$spec"
      [ $# -gt 0 ] && [[ " $* " != *" $name "* ]] && continue
      # shellcheck disable=SC2086
      tag="$(tag_of $paths)"; ref="$reg/oop/$name:$tag"
      if crane digest --insecure "$ref" >/dev/null 2>&1; then
        echo "unchanged $ref"
        continue
      fi
      if [ "${BUILDX:-0}" = 1 ]; then
        docker buildx build --push -f "$dockerfile" -t "$ref" \
          --cache-from "type=registry,ref=$reg/cache/$name,registry.insecure=true" \
          --cache-to "type=registry,ref=$reg/cache/$name,mode=max,registry.insecure=true,image-manifest=true" \
          --provenance=false "$ctx"
      else
        docker build -q -f "$dockerfile" -t "$ref" "$ctx" >/dev/null
        docker save "$ref" -o "$tmp/image.tar"
        crane push --insecure "$tmp/image.tar" "$ref" >/dev/null 2>&1
        rm -f "$tmp/image.tar"
      fi
      echo "pushed $ref"
    done
    ;;
  *)
    sed -n '2,13p' "$0" >&2
    exit 2
    ;;
esac
