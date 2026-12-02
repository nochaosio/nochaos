#!/usr/bin/env bash
# Posts a progress message to Discord, optionally with screenshots.
# Usage: scripts/notify.sh "message" [image.png ...]   (up to 10 images)
# Reads DISCORD_WEBHOOK_URL from .env.local (gitignored); never commit it.
# A DISCORD_WEBHOOK_URL already in the environment wins over .env.local.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
env_hook="${DISCORD_WEBHOOK_URL:-}"
[ -f "$root/.env.local" ] && . "$root/.env.local"
[ -n "$env_hook" ] && DISCORD_WEBHOOK_URL="$env_hook"
[ -n "${DISCORD_WEBHOOK_URL:-}" ] || { echo "notify: DISCORD_WEBHOOK_URL not set, skipping" >&2; exit 0; }
msg="${1:?message required}"
shift
payload="$(jq -n --arg c "**[OOP]** $msg" '{content: ($c | .[0:1990]), username: "nochaos"}')"
if [ "$#" -eq 0 ]; then
  curl -fsS -H 'Content-Type: application/json' -d "$payload" "$DISCORD_WEBHOOK_URL" >/dev/null || echo "notify: send failed" >&2
  exit 0
fi
[ "$#" -le 10 ] || { echo "notify: at most 10 images per message" >&2; exit 1; }
args=(--form-string "payload_json=$payload")
i=0
for f in "$@"; do
  [ -f "$f" ] || { echo "notify: no such file: $f" >&2; exit 1; }
  args+=(-F "files[$i]=@$f")
  i=$((i + 1))
done
curl -fsS "${args[@]}" "$DISCORD_WEBHOOK_URL" >/dev/null || echo "notify: send failed" >&2
