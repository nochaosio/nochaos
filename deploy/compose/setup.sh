#!/usr/bin/env bash
# setup.sh: writes .env with secrets of this installation, once. Every
# installation gets its own keys and passwords; nothing is shared with the
# examples in the documentation. Run it again: it keeps an existing .env and
# only adds what is missing.
#
#   ./setup.sh && docker compose up -d
#   NOCHAOS_LITE=1 ./setup.sh     without stream analytics (less memory)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
env="$here/.env"
hex() { od -An -tx1 -N"$1" /dev/urandom | tr -d ' \n'; }
touch "$env"
chmod 600 "$env"
add() { # name value: only when the name is not there yet
  grep -q "^$1=" "$env" || { echo "$1=$2" >>"$env"; echo "setup: $1 generated"; }
}
add NOCHAOS_NOTIFY_KEY "$(hex 32)"
add NOCHAOS_POSTGRES_PASSWORD "$(hex 16)"
add NOCHAOS_REDIS_PASSWORD "$(hex 16)"
add NOCHAOS_S3_ACCESS_KEY "GK$(hex 12)"
add NOCHAOS_S3_SECRET_KEY "$(hex 32)"
add NOCHAOS_GARAGE_RPC_SECRET "$(hex 32)"
add NOCHAOS_GARAGE_ADMIN_TOKEN "$(hex 24)"
# The full platform: stream analytics (Kafka + Flink) compute SLOs, grouped
# errors, failure patterns, the service graph and log patterns. NOCHAOS_LITE=1
# leaves them out on a small machine (README, "Lite").
if [ "${NOCHAOS_LITE:-0}" = 1 ]; then add COMPOSE_FILE compose.yaml; else add COMPOSE_FILE compose.yaml:compose.stream.yaml; fi
echo "setup: secrets in $env (keep it: the notification key seals second-factor secrets and webhook URLs)"
