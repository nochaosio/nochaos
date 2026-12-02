#!/usr/bin/env bash
# test.sh: static checks of the Compose stack (no containers):
# compose refuses to start without secrets, setup.sh is idempotent, the file
# is valid and no fixed secret is left. Leaves no .env behind.
set -euo pipefail
cd "$(dirname "$0")"
[ ! -e .env ] || { echo "test.sh: move your .env away first" >&2; exit 2; }
trap 'rm -f .env first.env err.txt' EXIT
if docker compose config -q 2>err.txt; then echo "FAIL compose accepted a missing .env"; exit 1; fi
grep -q "run ./setup.sh first" err.txt && echo "ok   refuses to start without secrets"
./setup.sh >/dev/null; cp .env first.env; ./setup.sh >/dev/null
diff -q first.env .env >/dev/null && echo "ok   setup.sh is idempotent"
[ "$(stat -c %a .env)" = 600 ] && echo "ok   .env is mode 600"
docker compose config -q && echo "ok   valid compose file"
docker compose -f compose.yaml -f compose.stream.yaml config -q && echo "ok   valid with compose.stream.yaml"
docker compose config --services | grep -qx flink-jobmanager && echo "ok   stream analytics on by default"
rm .env; NOCHAOS_LITE=1 ./setup.sh >/dev/null
! docker compose config --services | grep -qx kafka && echo "ok   NOCHAOS_LITE=1 leaves the stream out"
if grep -nE 'POSTGRES_PASSWORD: nochaos|0123456789abcdef|6f6f702d646576|ALLOW_PRIVATE_TARGETS: "true"' compose.yaml; then echo "FAIL fixed secret left"; exit 1; fi
echo "ok   no fixed secret left"
