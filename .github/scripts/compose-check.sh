#!/usr/bin/env bash
# compose-check.sh: `docker compose config` on every compose file of the repo, with dummy
# values for required variables and placeholder env_files, in a throwaway copy.
set -u
root=$(pwd); work=$(mktemp -d); cp -r . "$work/"; cd "$work"; fail=0
# dev/compose.yaml includes the tenant stack make dev renders; an empty one, as scripts/dev.sh writes without it.
mkdir -p .dev/tenant; [ -e .dev/tenant/compose.yaml ] || printf 'services: {}\n' > .dev/tenant/compose.yaml
# Overlays: on an upstream compose file that is not in this repository, or on
# compose.yaml next to them (deploy/compose/test.sh checks that pair).
overlays='^(e2e/demos/otel-demo/compose\.oma\.yaml|deploy/compose/compose\.stream\.yaml)$'
for f in $(git ls-files | grep -E '(^|/)(docker-)?compose[^/]*\.ya?ml$' | grep -v '/overrides/' | grep -vE "$overlays"); do
  d=$(dirname "$f"); b=$(basename "$f")
  ( cd "$d"
    for e in $(grep -oE '[./A-Za-z0-9_-]+\.env\b' "$b" | grep -oE '[./A-Za-z0-9_-]+\.env$' | sort -u) .env; do mkdir -p -- "$(dirname -- "$e")"; [ -e "$e" ] || : > "$e"; done
    vars=$(grep -ohE '\$\{[A-Za-z_][A-Za-z0-9_]*' "$b" | tr -d '${' | sort -u | awk '{ if ($0 ~ /PORT$/) v = "12345"; else if ($0 ~ /(BIND|_IP)$/) v = "127.0.0.1"; else if ($0 ~ /(SRC|DIR|PATH)$/) v = "/tmp/x"; else v = "x"; print $0 "=" v }')
    if out=$(env $vars docker compose -f "$b" config -q 2>&1); then echo "ok   $f"; else echo "FAIL $f: $(echo "$out" | tail -1)"; exit 1; fi
  ) || fail=1
done
rm -rf "$work"; exit $fail
