# Shared functions for the qa/languages run.sh scripts. Usage: source ../lib/common.sh
# Contract of every app (port 8080):
#   GET /work?i=N   logs "qa-work ok i=N", calls the HTTP downstream
#                   (qa-langs-downstream) and, when the language has a
#                   ready-made instrumentation, Redis (qa-langs-redis); 200
#   GET /error?i=N  logs "qa-work failed i=N" (ERROR) and throws an exception; 500
set -euo pipefail
QA_LANGS="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export QA_SCRATCH="${QA_SCRATCH:-/tmp/claude-1000/-home-apolzek-Workdir-github-com-nochaosio/fce440a7-ebad-43a8-8d79-076d3ce5e19f/scratchpad/langs}"
export QA_ENV="${QA_ENV:-qa-langs}"
NET=qa-langs-net
N="${N:-20}"; E="${E:-5}"
RUN_ID="${RUN_ID:-$(date +%m%d%H%M)}"
FLUSH_S="${FLUSH_S:-25}"

[ -f "$QA_SCRATCH/$QA_ENV.env" ] || node "$QA_LANGS/lib/key.mjs" up "$QA_ENV" >/dev/null
# shellcheck disable=SC1090
source "$QA_SCRATCH/$QA_ENV.env"
OTLP_HOST="${OOP_INGEST#https://}"

log() { printf '\n== %s\n' "$*"; }

infra_up() {
  docker network inspect "$NET" >/dev/null 2>&1 || docker network create "$NET" >/dev/null
  docker inspect qa-langs-downstream >/dev/null 2>&1 || docker run -d --name qa-langs-downstream --network "$NET" nginx:1.29-alpine >/dev/null
  docker inspect qa-langs-redis >/dev/null 2>&1 || docker run -d --name qa-langs-redis --network "$NET" redis:8-alpine >/dev/null
  docker inspect qa-langs-client >/dev/null 2>&1 || docker run -d --name qa-langs-client --network "$NET" --entrypoint sleep curlimages/curl:8.16.0 infinity >/dev/null
}

infra_down() {
  docker rm -f qa-langs-downstream qa-langs-redis qa-langs-client >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}

# Default OTLP variables (Get started snippet, HTTP tab) + fast export.
otel_env() {
  printf '%s\n' \
    "OTEL_EXPORTER_OTLP_ENDPOINT=$OOP_INGEST" \
    "OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf" \
    "OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20$OOP_TOKEN" \
    "OTEL_RESOURCE_ATTRIBUTES=service.version=1.0.0,service.namespace=qa-langs" \
    "OTEL_BSP_SCHEDULE_DELAY=500" "OTEL_BLRP_SCHEDULE_DELAY=500" \
    "OTEL_METRIC_EXPORT_INTERVAL=5000" "OTEL_METRIC_EXPORT_TIMEOUT=5000"
}

# build <tag> <dir>
build() { log "build $1"; docker build -q -t "$1" "$2" >/dev/null; }

# run_app <container> <service> <image> [docker args...]  (extra env via ENV_EXTRA, one per line)
run_app() {
  local name=$1 svc=$2 image=$3; shift 3
  local envf; envf=$(mktemp -p "$QA_SCRATCH" envXXXX)
  # the last occurrence of each variable wins (ENV_EXTRA overrides the default)
  { otel_env; echo "OTEL_SERVICE_NAME=$svc"; printf '%s\n' "${ENV_EXTRA:-}"; } | grep -v '^$' \
    | awk -F= '{k=$1; v[k]=$0; if(!(k in o)){o[k]=++n; ks[n]=k}} END{for(i=1;i<=n;i++) print v[ks[i]]}' > "$envf"
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker run -d --name "$name" --network "$NET" --env-file "$envf" "$@" "$image" >/dev/null
  rm -f "$envf"
}

# wait_ready <container> [seconds]: TCP only (does not create a span)
wait_ready() {
  local name=$1 t=${2:-180} rc
  for _ in $(seq "$t"); do
    # exit 7 = connection refused; 28 (timeout) or 0 = port open
    rc=$(docker exec qa-langs-client sh -c "curl -s -o /dev/null --max-time 1 telnet://$name:8080 </dev/null; echo \$?" 2>/dev/null || echo 7)
    case "$rc" in 0|28|56) return 0 ;; esac
    if ! docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null | grep -q true; then echo "container $name stopped"; docker logs --tail 50 "$name"; return 1; fi
    sleep 1
  done
  echo "timeout waiting for $name"; return 1
}

# traffic <container> <out-file>: N /work + E /error, records the HTTP codes
traffic() {
  local name=$1 out=$2
  sleep "${WARMUP_S:-3}"
  docker exec qa-langs-client sh -c "
    for i in \$(seq 1 $N); do printf 'work %s %s\n' \$i \$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 http://$name:8080/work?i=\$i); done
    for i in \$(seq 1 $E); do printf 'error %s %s\n' \$i \$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 http://$name:8080/error?i=\$i); done" > "$out"
  echo "work 200: $(grep -c '^work .* 200$' "$out")/$N   error 500: $(grep -c '^error .* 500$' "$out")/$E"
}

# finish <container> <results-dir>: waits for the flush, stops with SIGTERM (final flush) and keeps the log
finish() {
  local name=$1 dir=$2
  sleep "$FLUSH_S"
  docker stop -t 30 "$name" >/dev/null 2>&1 || true
  docker logs "$name" > "$dir/app.log" 2>&1 || true
  tail -c 200000 "$dir/app.log" > "$dir/app.log.tmp" && mv "$dir/app.log.tmp" "$dir/app.log"
  # never leave the key in the evidence
  sed -i "s/$OOP_TOKEN/<OOP_TOKEN>/g" "$dir/app.log"
  docker rm -f "$name" >/dev/null 2>&1 || true
}

verify() { node "$QA_LANGS/lib/verify.mjs" "$@" --requests "$N" --errors "$E"; }

# case <lang> <method> <image> [verify-flags] -- [docker args]
#   runs the full case: app -> traffic -> flush -> verification
run_case() {
  local lang=$1 method=$2 image=$3; shift 3
  local vflags=()
  while [ $# -gt 0 ] && [ "$1" != "--" ]; do vflags+=("$1"); shift; done
  [ "${1:-}" = "--" ] && shift
  local svc="ql-$lang-$method-$RUN_ID" name="ql-$lang-$method"
  local dir="$QA_LANGS/$lang/results/$method"
  mkdir -p "$dir"; rm -f "$dir"/*.png
  log "$lang/$method -> service $svc"
  run_app "$name" "$svc" "$image" "$@"
  wait_ready "$name" "${READY_S:-180}"
  traffic "$name" "$dir/traffic.txt" | tee "$dir/traffic-summary.txt"
  finish "$name" "$dir"
  verify --service "$svc" --lang "$lang" --method "$method" --dir "$dir" "${vflags[@]}" | tee "$dir/verify.log"
}
