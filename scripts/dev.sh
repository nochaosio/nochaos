#!/usr/bin/env bash
# Local development without the cluster (README, "Local development without
# the cluster"): Docker Compose with the platform core, the edge (Envoy +
# authz), the telemetry pipeline, and ONE shared tenant sub-stack holding only
# the components the selected modules need.
#
#   scripts/dev.sh up [modules]   # modules: comma-separated, default all
#   STREAM=1 scripts/dev.sh up    # also Kafka + Flink (the stream analytics jobs)
#   SEED=0 scripts/dev.sh up      # community: leave the first run to the portal's first screen
#
# The community edition (the default, docs/editions.md) runs one
# organization: the seed admin is created through the first run
# (POST /api/setup), exactly as a person does on the portal's first screen.
#   scripts/dev.sh status | logs [service] | watch | down [--volumes]
#
# Modules (dev/modules.json): apm, infrastructure, logs, metrics, events, alerts, slo, rum, replay, synthetics, llm, mcp, flow,
# templates, analytics, anomalies, incidents, catalog, notebooks.
# Modules left out are not started and are switched off in flagd, so the
# portal does not show screens without a backend.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
state="$root/.dev"
compose=(docker compose -f "$root/dev/compose.yaml" --env-file "$state/env")
# BuildKit attaches a provenance attestation with a timestamp to every build,
# so a fully cached `up --build` still yields a new image digest and Compose
# recreates every container of it. Dev images need no attestations.
export BUILDX_NO_DEFAULT_ATTESTATIONS=1
helm_image=alpine/helm:3.22.0
app_port="${OOP_DEV_APP_PORT:-18080}"
ingest_port="${OOP_DEV_INGEST_PORT:-14318}"
app="http://localhost:$app_port"
seed_user=alice seed_pass=alice-password-123
edition=community
[ "${EDITION:-community}" = community ] || { echo "dev: this repository runs the community edition only (EDITION=community)" >&2; exit 1; }

die() { echo "dev: $*" >&2; exit 1; }
need() { command -v "$1" >/dev/null || die "$1 is required"; }

all_modules() { jq -r 'keys[] | select(startswith("_") | not)' "$root/dev/modules.json" | paste -sd, -; }

# Prints "components services" for a module list, or fails on an unknown module.
resolve() {
  jq -r --arg mods "$1" '
    ($mods | split(",") | map(select(. != ""))) as $want
    | ($want - (keys | map(select(startswith("_") | not)))) as $bad
    | if ($bad | length) > 0 then error("unknown module(s): \($bad | join(", "))") else . end
    | [ $want[] as $m | .[$m] ] as $sel
    | "\([$sel[].components[]] | unique | join(","))\t\([$sel[].services[]] | unique | join(","))"
  ' "$root/dev/modules.json"
}

render_tenant_stack() {
  local components=$1
  mkdir -p "$state/tenant"
  # The chart is the single source of the tenant components; publicURL makes
  # Grafana's root URL match the dev entry point.
  # One metrics store serves every local account here, so the per-tenant
  # series limits of the chart (sized for one account) are raised:
  # with them, a few accounts fill the hour and new series are dropped.
  docker run --rm -u "$(id -u):$(id -g)" -v "$root/infra/charts/tenant-stack:/chart:ro" "$helm_image" \
    template dev /chart --set tenant=devshared --set namespace=dev --set "publicURL=$app" \
    --set metrics.maxHourlySeries=500000 --set metrics.maxDailySeries=1000000 > "$state/tenant/render.yaml"
  # tenant_stack.py rewrites the config files in place and prunes stale ones:
  # deleting the directory would leave running containers bind-mounted to
  # the deleted inode (an empty directory inside the container).
  if [ -n "$components" ]; then
    # In-house images (oop/*) are built from their context (infra/images/builds.yaml).
    local builds=()
    mapfile -t builds < <(python3 -c 'import sys, yaml
for i in yaml.safe_load(open(sys.argv[1]))["own_images"]:
    print("--build=%s=../../%s" % (i["name"], i["context"]))' "$root/infra/images/builds.yaml")
    python3 "$root/dev/tenant_stack.py" --render "$state/tenant/render.yaml" --components "$components" --out "$state/tenant" "${builds[@]}"
  else
    rm -rf "$state/tenant/files"
    printf 'services: {}\n' > "$state/tenant/compose.yaml"
  fi
}

# flagd: the module flags (infra/flags/modules.flagd.json), with the modules
# that are not running turned off.
render_flags() {
  mkdir -p "$state/flags"
  jq --arg mods "$1" '
    ($mods | split(",")) as $on
    | .flags |= with_entries(
        if (.key | startswith("module.")) and ((.key | ltrimstr("module.")) as $m | $on | index($m) | not)
        then .value.defaultVariant = "off"
        # A listed module is on for every local account, even one whose
        # flag only turns it on for accounts that opted in (module.mcp).
        elif (.key | startswith("module.")) then .value.defaultVariant = "on" | del(.value.targeting)
        else . end)
  ' "$root/infra/flags/modules.flagd.json" > "$state/flags/modules.flagd.json.tmp"
  # flagd watches the file: replace it in one step.
  mv "$state/flags/modules.flagd.json.tmp" "$state/flags/modules.flagd.json"
}

# events-gw: dev/config/events-gw.yaml, writing to tenant-router. With the
# stream (Kafka + Flink), events also go to events.raw, so the usage
# aggregator counts them (Usage page, quotas).
render_events_gw() {
  local stream=0
  stream_on && stream=1
  python3 - "$root/dev/config/events-gw.yaml" "$state/events-gw.yaml" "$stream" <<'PY'
import sys, yaml
cfg = yaml.safe_load(open(sys.argv[1]))
if sys.argv[3] == "1":
    cfg["sinks"]["kafka"] = {
        "type": "kafka", "inputs": ["shape"], "bootstrap_servers": "kafka:9092", "topic": "events.raw",
        "key_field": "tenant_id", "encoding": {"codec": "json"},
    }
yaml.safe_dump(cfg, open(sys.argv[2], "w"), sort_keys=False)
PY
}

backends_spec() {
  local out=() c
  for c in ${1//,/ }; do
    case $c in
      metrics) out+=("metrics=http://metrics:8428") ;;
      traces) out+=("traces=http://traces:10428") ;;
      logs) out+=("logs=http://logs:9428") ;;
      events) out+=("events=http://events:8123") ;;
      grafana) out+=("grafana=http://grafana:3000") ;;
      jaeger) out+=("jaeger=http://jaeger:8080") ;;
      *) die "no address for tenant component $c" ;;
    esac
  done
  local IFS=,; echo "${out[*]}"
}

write_env() {
  local components=$1 services=$2 token=${3:-}
  local profiles=$components overlay=pipeline-none.yaml
  [ -n "$services" ] && profiles="${profiles:+$profiles,}$services"
  [ -n "$token" ] && profiles="${profiles:+$profiles,}loadgen"
  if stream_on; then profiles="${profiles:+$profiles,}stream"; overlay=pipeline-stream.yaml; fi
  # The tenant-stack init containers share their component's profile.
  # Session recordings: the API only connects to the bucket when the
  # collector (and Garage) are part of the selection.
  local s3_endpoint="" rum=0
  if [[ ",$services," == *,objstore,* ]]; then s3_endpoint=objstore:3900; rum=6; fi
  # Synthetic probes: the API reaches the prober for "Test" and "Run now".
  local prober_url=""
  if [[ ",$services," == *,prober,* ]]; then prober_url=http://prober:8080; fi
  cat > "$state/env" <<EOF
COMPOSE_PROFILES=$profiles
TENANT_BACKENDS=$(backends_spec "$components")
OOP_DEV_APP_URL=$app
OOP_DEV_INGEST_URL=http://localhost:$ingest_port
OOP_DEV_EDITION=$edition
OOP_DEV_TOKEN=$token
OOP_DEV_EVENTS=$([[ ",$components," == *,events,* ]] && echo true || echo false)
OOP_DEV_RUM=$rum
OOP_DEV_PIPELINE_OVERLAY=$overlay
OOP_DEV_S3_ENDPOINT=$s3_endpoint
OOP_DEV_PROBER_URL=$prober_url
OOP_DEV_S3_ACCESS_KEY=GK0123456789abcdef01234567
OOP_DEV_S3_SECRET_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
EOF
}

# STREAM=1 adds Kafka and the Flink jobs (profile stream in dev/compose.yaml).
stream_on() { [ "${STREAM:-0}" = 1 ] || [ "${STREAM:-}" = true ]; }

api_call() { curl -fsS -b "$state/cookies" -c "$state/cookies" -H 'Content-Type: application/json' "$@"; }

# seed_community: the first run creates the organization and its admin
# (the seed user) once; afterwards the admin signs in.
seed_community() {
  if [ "$(curl -fsS "$app/api/setup" | jq -r .required)" = true ]; then
    api_call -X POST -d "{\"organization\":\"Acme\",\"email\":\"$seed_user@example.com\",\"username\":\"$seed_user\",\"password\":\"$seed_pass\"}" \
      "$app/api/setup" > "$state/$seed_user.json"
  fi
  api_call -X POST -d "{\"login\":\"$seed_user\",\"password\":\"$seed_pass\"}" "$app/api/auth/login" >/dev/null \
    || die "the seed admin $seed_user cannot sign in (another admin ran the first run? scripts/dev.sh down --volumes starts over)"
  # The first run happened on the portal: a key for the load generator.
  if [ ! -s "$state/$seed_user.json" ]; then
    api_call -X POST -d '{"environment":"production"}' "$app/api/tokens" | jq '{token: .plain}' > "$state/$seed_user.json"
  fi
}

seed() {
  # Ready = the API answers and the tenant sub-stack is healthy for the account.
  for _ in $(seq 1 90); do curl -fs "$app/api/setup" >/dev/null 2>&1 && break; sleep 2; done
  curl -fs "$app/api/setup" >/dev/null || die "API not answering on $app (scripts/dev.sh logs api)"
  local running
  running=$(curl -fsS "$app/api/setup" | jq -r .edition)
  [ "$running" = "$edition" ] || die "the API runs the $running edition, not $edition (scripts/dev.sh logs api)"
  seed_community
  local status=""
  for _ in $(seq 1 90); do
    status=$(api_call "$app/api/me" | jq -r .tenant.status)
    [ "$status" = active ] && break
    sleep 2
  done
  [ "$status" = active ] || { api_call "$app/api/health" | jq -c '.components[] | select(.status=="down")' >&2; die "account not active: a component of the sub-stack is down"; }
}

up() {
  need docker; need jq; need python3; need curl
  python3 -c 'import yaml' 2>/dev/null || die "python3 needs PyYAML (pip install pyyaml)"
  local modules=${1:-$(all_modules)} line components services
  line=$(resolve "$modules") || exit 1
  components=${line%%$'\t'*}; services=${line#*$'\t'}
  mkdir -p "$state"
  echo "edition:    $edition"
  echo "modules:    $modules"
  echo "sub-stack:  ${components:-none}"
  stream_on && echo "stream:     Kafka + Flink (trace-analytics, log-patterns, schema-drift, usage, insights)"
  render_tenant_stack "$components"
  render_flags "$modules"
  render_events_gw
  local token
  write_env "$components" "$services" ""
  # Switching modules: stop what the new selection does not include
  # (Compose leaves services of inactive profiles running).
  local stale
  stale=$(comm -23 <("${compose[@]}" --profile '*' config --services | sort) <("${compose[@]}" config --services | sort) | grep -vx loadgen || true)
  # shellcheck disable=SC2086
  [ -n "$stale" ] && "${compose[@]}" --profile '*' rm -sf $stale >/dev/null 2>&1
  "${compose[@]}" up -d --build --remove-orphans
  if [ "$edition" = community ] && [ "${SEED:-1}" = 0 ] && [ "$(curl -fsS --retry 60 --retry-all-errors --retry-delay 2 "$app/api/setup" | jq -r .required)" = true ]; then
    echo "first run pending: open $app to create the organization and its admin"
  else
    seed
  fi
  token=$(jq -r '.token // empty' "$state/$seed_user.json" 2>/dev/null || true)
  if [ -n "$token" ]; then
    write_env "$components" "$services" "$token"
    "${compose[@]}" up -d --remove-orphans loadgen >/dev/null
  fi
  echo "$modules" > "$state/modules"
  # Without a seeded user (SEED=0) there is no account to name yet.
  local who="$seed_user / $seed_pass" key="key in .dev/$seed_user.json"
  if [ ! -f "$state/$seed_user.json" ]; then
    who="first run: create the organization and its admin there"
    key="create an API key in the portal (Settings > API keys)"
  fi
  cat <<EOF

make dev is up ($(( SECONDS ))s), $edition edition
  portal   $app          $who
  ingest   http://localhost:$ingest_port (OTLP HTTP, gRPC on ${OOP_DEV_INGEST_GRPC_PORT:-14317}), $key
  mail     http://localhost:18025$(stream_on && printf '\n  flink    http://localhost:%s' "${OOP_DEV_FLINK_PORT:-18081}")
  postgres postgres://oop:oop@localhost:15432/oop
Faster front-end loop: OOP_URL=$app make dev-portal  ->  http://localhost:5173
EOF
}

case "${1:-up}" in
  up) shift || true; up "${1:-${MODULES:-}}" ;;
  status) [ -f "$state/env" ] || die "not running (scripts/dev.sh up)"; echo "modules: $(cat "$state/modules" 2>/dev/null)"; "${compose[@]}" ps --format 'table {{.Service}}\t{{.Status}}' ;;
  logs) shift; "${compose[@]}" logs -f --tail=100 "$@" ;;
  watch) "${compose[@]}" watch ;;
  demo)
    # A page that records itself with the browser SDK: the fastest way to
    # see Frontend > Sessions with your own clicks instead of loadgen's.
    [ -f "$state/$seed_user.json" ] || die "not running (scripts/dev.sh up)"
    port="${2:-18090}"; demo="$state/rum-demo"; mkdir -p "$demo"
    key=$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['token'])" "$state/$seed_user.json")
    sed -e "s#__OOP_API_KEY__#$key#" -e "s#__OOP_APP__#$app#g" -e "s#__OOP_INGEST__#http://localhost:$ingest_port#g" dev/rum-demo/index.html > "$demo/index.html"
    echo "demo site  http://localhost:$port  (click around, then open $app/sessions)"
    exec python3 -m http.server "$port" --bind 127.0.0.1 --directory "$demo" ;;
  down)
    [ -f "$state/env" ] || exit 0
    if [ "${2:-}" = --volumes ]; then "${compose[@]}" --profile '*' down --volumes --remove-orphans; rm -rf "$state"
    else "${compose[@]}" --profile '*' down --remove-orphans; fi ;;
  *) die "usage: scripts/dev.sh up [modules] | status | logs [service] | watch | demo [port] | down [--volumes]" ;;
esac
