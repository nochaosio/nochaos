# Sourced by every qa/world/<scenario>/run.sh: the run's key and ingest URL,
# a compose project named after the scenario and its teardown on exit.
#   stack_up [compose args]   build and start the scenario's compose file
#   stack_down                stop it and remove containers, networks, volumes, local images
set -uo pipefail
WORLD="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO="$(cd "$WORLD/../.." && pwd)"
SCN="$(basename "$(pwd)")"
export RUN_ID="${RUN_ID:-w$(date +%m%d%H%M)}"
KEYF="$REPO/results/world/key.env"
[ -f "$KEYF" ] || node "$WORLD/lib/world.mjs" key up >&2
set -a; . "$KEYF"; set +a
# host:port of the ingest endpoint for agents that want them apart
export OOP_INGEST_HOST="$(echo "$OOP_INGEST" | sed -E 's#^https?://##; s#/.*##; s#:.*##')"
export COMPOSE_PROJECT_NAME="tw-${SCN}"
stack_up() { docker compose up -d --build --quiet-pull "$@"; }
stack_down() { docker compose down -v --remove-orphans --rmi local >/dev/null 2>&1 || true; }
trap stack_down EXIT
check() { node "$WORLD/$SCN/check.mjs" "$@"; }
