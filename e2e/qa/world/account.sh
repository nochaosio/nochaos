#!/usr/bin/env bash
# The qa/world account: the admin of your installation (OOP_LOGIN /
# OOP_PASSWORD, from config.env, .env.local or the environment). up writes it
# to results/world/account.txt (gitignored); down revokes the campaign key.
set -euo pipefail
cd "$(dirname "$0")/../.."
load() { [[ -f "$1" ]] && { set -a; source "$1"; set +a; }; }
saved=$(export -p); load config.env; load .env.local; eval "$saved" 2>/dev/null || true
f=results/world/account.txt; mkdir -p results/world
case "${1:-}" in
  up)
    [ -n "${OOP_LOGIN:-}" ] && [ -n "${OOP_PASSWORD:-}" ] || { echo "set OOP_LOGIN and OOP_PASSWORD" >&2; exit 2; }
    (umask 077; printf 'username %s\npassword %s\n' "$OOP_LOGIN" "$OOP_PASSWORD" > "$f")
    echo "account: $OOP_LOGIN" ;;
  down)
    node qa/world/lib/world.mjs key down || true
    rm -f "$f" results/world/session.json ;;
  *) echo "usage: $0 up|down"; exit 2 ;;
esac
