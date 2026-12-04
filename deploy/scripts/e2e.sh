#!/usr/bin/env bash
# End to end on kind: installs the nochaos chart (the whole community
# edition), signs in as the admin made by the first run, sends traffic with
# the services image's load generator through the ingest edge and reads every
# signal back through the API.
#
#   scripts/e2e.sh                # cluster nochaos-e2e, images from GHCR
#   IMAGES=local scripts/e2e.sh   # images built by make dev in this checkout (oop/*:dev)
#   STREAM=0 scripts/e2e.sh       # without Kafka + Flink (they are on by default)
#   KEEP=1 scripts/e2e.sh         # leave the cluster running
#   CHART=oci://ghcr.io/nochaosio/charts/nochaos scripts/e2e.sh  # a published chart
#   VERSION=0.1.0                 # with CHART: the chart version
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cluster=${CLUSTER:-nochaos-e2e} ns=${NAMESPACE:-nochaos} rel=${RELEASE:-nochaos}
app_port=${APP_PORT:-18180} ingest_port=${INGEST_PORT:-18318}
A="http://127.0.0.1:$app_port" C="$(mktemp)"
user=owner pass="e2e-$(openssl rand -hex 8)"
helm=${HELM:-helm}
fails=0
pass() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; fails=$((fails + 1)); }
check() { local what=$1; shift; if "$@"; then pass "$what"; else fail "$what"; fi; }
# eventually runs a command until it succeeds. The command must do its own
# reading (a function below): an argument like "$(api ...)" would be expanded
# once, before the first try, and every retry would test the same answer.
eventually() { local what=$1 i; shift; for i in $(seq 1 "${TRIES:-120}"); do "$@" && { pass "$what"; return; }; sleep 5; done; fail "$what"; }
cleanup() {
  [ -n "${pf:-}" ] && kill "$pf" 2>/dev/null || true
  rm -f "$C"
  [ "${KEEP:-0}" = 1 ] || kind delete cluster --name "$cluster" >/dev/null 2>&1 || true
  rm -f "${kubeconfig:-}"
}
trap cleanup EXIT

kind get clusters | grep -qx "$cluster" || kind create cluster --name "$cluster" --wait 120s
# A kubeconfig of its own: every kubectl and helm call below talks to this
# cluster even if the current context of ~/.kube/config changes meanwhile.
kubeconfig="$(mktemp)"
kind get kubeconfig --name "$cluster" >"$kubeconfig"
export KUBECONFIG="$kubeconfig"
# A rerun on the same cluster keeps the admin the first run already made.
old_pass=$(kubectl -n "$ns" get secret "$rel-admin" -o jsonpath='{.data.password}' 2>/dev/null | base64 -d 2>/dev/null || true)
[ -n "$old_pass" ] && pass=$old_pass

sets=(--set "global.publicURL=$A" --set "global.ingestURL=http://127.0.0.1:$ingest_port"
  --set platform.admin.organization=E2E --set platform.admin.email=admin@example.com
  --set "platform.admin.username=$user" --set "platform.admin.password=$pass"
  --set platform.prober.allowPrivateTargets=true)
if [ "${IMAGES:-}" = local ]; then
  for i in services portal flink-jobs; do
    docker image inspect "oop/$i:dev" >/dev/null 2>&1 || { [ "$i" = flink-jobs ] && [ "${STREAM:-1}" = 0 ]; } || { echo "e2e: oop/$i:dev missing (make dev builds it)" >&2; exit 1; }
    if docker image inspect "oop/$i:dev" >/dev/null 2>&1; then
      docker tag "oop/$i:dev" "nochaos-e2e/$i:local"
      kind load docker-image --name "$cluster" "nochaos-e2e/$i:local" >/dev/null
    fi
  done
  sets+=(--set platform.image.services.repository=nochaos-e2e/services --set platform.image.services.tag=local
    --set platform.image.portal.repository=nochaos-e2e/portal --set platform.image.portal.tag=local
    --set platform.image.pullPolicy=Never
    --set stream.flink.image.repository=nochaos-e2e/flink-jobs --set stream.flink.image.tag=local --set stream.flink.pullPolicy=Never)
fi
[ "${STREAM:-1}" = 0 ] && sets+=(--set global.stream.enabled=false)

echo "== install"
# The charts: a checkout of nochaosio/nochaos-helm-charts next to this
# repository, or the published ones.
charts=${NOCHAOS_CHARTS:-$root/../../nochaos-helm-charts}
if [ -z "${CHART:-}" ] && [ ! -d "$charts/charts/nochaos" ]; then CHART=oci://ghcr.io/nochaosio/charts/nochaos; fi
chart=${CHART:-$charts/charts/nochaos}
if [ -z "${CHART:-}" ]; then $helm dependency update "$chart" >/dev/null; elif [[ "$chart" != oci://* ]]; then $helm repo update >/dev/null; fi
echo "   chart: $chart${VERSION:+ $VERSION}"
start=$SECONDS
$helm upgrade --install "$rel" "$chart" ${VERSION:+--version "$VERSION"} -n "$ns" --create-namespace --wait --timeout 20m "${sets[@]}"
echo "   installed in $((SECONDS - start))s"
kubectl -n "$ns" get pods

kubectl -n "$ns" port-forward "svc/$rel-edge" "$app_port:8080" "$ingest_port:4318" >/dev/null 2>&1 &
pf=$!
for _ in $(seq 1 30); do curl -fs "$A/healthz" >/dev/null 2>&1 && break; sleep 1; done

api() { curl -fsS -b "$C" -c "$C" -H 'Content-Type: application/json' "$@"; }
code() { curl -s -o /dev/null -w '%{http_code}' -b "$C" "$A$1"; }
# is PATH FILTER VALUE: the API's answer, through jq -r, equals VALUE.
is() { [ "$(api "$A$1" | jq -r "$2" 2>/dev/null)" = "$3" ]; }
# positive PATH FILTER: the API's answer, through jq, is a number above 0.
positive() { local v; v=$(api "$A$1" | jq "$2" 2>/dev/null); [ "${v:-0}" -gt 0 ] 2>/dev/null; }

echo "== first run and sign-in"
check "community edition" [ "$(curl -fsS "$A/api/setup" | jq -r .edition)" = community ]
check "first run done by ADMIN_* (no setup screen)" [ "$(curl -fsS "$A/api/setup" | jq -r .required)" = false ]
check "admin signs in" api -X POST -d "{\"login\":\"$user\",\"password\":\"$pass\"}" "$A/api/auth/login" -o /dev/null
eventually "organization active (every store answers)" is /api/me .tenant.status active
check "portal served" [ "$(code /)" = 200 ]
check "Grafana and Jaeger through the API proxy" [ "$(code /grafana/api/health)$(code /jaeger/)" = 200200 ]
new_key() { api -X POST -d '{"environment":"production"}' "$A/api/tokens" 2>/dev/null | jq -r '.plain // empty'; }
key=$(new_key || true)
if [ -z "$key" ]; then
  # A rerun on the same cluster: at the limit of keys, the oldest one goes.
  oldest=$(api "$A/api/tokens" | jq -r 'sort_by(.created_at) | .[0].id // empty')
  [ -n "$oldest" ] && api -X DELETE "$A/api/tokens/$oldest" >/dev/null
  key=$(new_key || true)
fi
check "API key created" [ -n "$key" ]

echo "== ingest"
I="http://127.0.0.1:$ingest_port"
check "ingest without a key -> 401" [ "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "$I/v1/traces")" = 401 ]
check "ingest with the key -> 200" [ "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Authorization: Bearer $key" -H 'Content-Type: application/json' -d '{"resourceSpans":[]}' "$I/v1/traces")" = 200 ]
kubectl -n "$ns" delete job e2e-loadgen --ignore-not-found >/dev/null
img=$(kubectl -n "$ns" get deploy "$rel-api" -o jsonpath='{.spec.template.spec.containers[0].image}')
# The namespace enforces Pod Security "restricted", as an installation should:
# every pod of the chart and this load generator meet it.
kubectl label --overwrite ns "$ns" pod-security.kubernetes.io/enforce=restricted >/dev/null
kubectl -n "$ns" apply -f - >/dev/null <<YAML
apiVersion: batch/v1
kind: Job
metadata: {name: e2e-loadgen}
spec:
  backoffLimit: 0
  template:
    spec:
      restartPolicy: Never
      securityContext: {runAsNonRoot: true, runAsUser: 65532, seccompProfile: {type: RuntimeDefault}}
      containers:
        - name: loadgen
          image: $img
          imagePullPolicy: IfNotPresent
          command: [/usr/local/bin/loadgen, "-endpoint=http://$rel-edge:4318", "-tokens=$key", -rps=2, -traces=6, -duration=4m, -incidents, -infra, -events=true, -rum=2]
          securityContext: {allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: {drop: [ALL]}}
YAML

echo "== read back"
eventually "traces searchable" positive /api/traces/services length
[ "$(api "$A/api/traces/services" | jq 'length' 2>/dev/null)" -gt 0 ] 2>/dev/null || echo "        last answer: $(curl -sS -b "$C" -w ' HTTP %{http_code}' "$A/api/traces/services" | head -c 300)"
eventually "RED metrics from spans (spanmetrics, 60 s flush)" positive "/api/red/services?range=15m" '[.services[]?] | length'
eventually "hosts (infrastructure metrics)" positive /api/infra/hosts length
eventually "events in ClickHouse" positive "/api/events/search?range=15m" length
eventually "browser sessions (rum-collector, Garage)" positive "/api/sessions?range=15m" .total
check "log patterns answer" [ "$(code /api/logs/patterns)" = 200 ]
for p in /api/red/overview /api/servicegraph /api/alerts /api/slos /api/rum/overview /api/environments /api/tokens; do
  c=$(code "$p"); [ "$c" = 200 ] && pass "$p 200" || fail "$p $c"
done
health=$(api "$A/api/health" | jq -c '[.components[] | select(.status != "ok" and .status != "up") | .component]')
check "every component up ($health)" [ "$health" = "[]" ]
if [ "${STREAM:-1}" != 0 ]; then
  echo "== stream"
  flink_jobs() { [ "$(kubectl -n "$ns" exec "$rel-flink-0" -c jobmanager -- curl -fs localhost:8081/jobs/overview | jq '[.jobs[] | select(.state == "RUNNING")] | length' 2>/dev/null)" -ge 5 ] 2>/dev/null; }
  eventually "Flink runs the community jobs" flink_jobs
fi

echo
[ "$fails" = 0 ] && echo "e2e: every check passed" || { echo "e2e: $fails check(s) failed"; exit 1; }
