#!/usr/bin/env bash
# Stream analytics end to end on make dev STREAM=1 (Kafka + Flink): sends
# deterministic OTLP fixtures (tests/stream_fixture.py) through the real
# ingestion path and checks what every Flink module makes of them through the
# API: exact service graph counts (also after a TaskManager crash: replay must
# not double count), SLO evaluation, log patterns, a retry storm, a deployment
# with its verdict, the learned schema, and tenant isolation.
#
#   make stream-test     # brings make dev STREAM=1 up when needed; about 10 minutes
set -uo pipefail
cd "$(dirname "$0")/.."
A=http://localhost:${OOP_DEV_APP_PORT:-18080}
I=http://localhost:${OOP_DEV_INGEST_PORT:-14318}
F=http://localhost:${OOP_DEV_FLINK_PORT:-18081}
C=$(mktemp); C2=$(mktemp); trap 'rm -f $C $C2' EXIT
compose=(docker compose -f dev/compose.yaml --env-file .dev/env)
fails=0; passes=0
pass() { passes=$((passes + 1)); printf 'PASS  %s\n' "$*"; }
fail() { fails=$((fails + 1)); printf 'FAIL  %s\n' "$*"; }
check() { local name="$1"; shift; if "$@"; then pass "$name"; else fail "$name"; fi; }
wait_for() { local timeout=$1; shift; local t0=$(date +%s); until "$@"; do [ $(( $(date +%s) - t0 )) -ge "$timeout" ] && return 1; sleep 5; done; }
get() { curl -s -b $C "$A$1"; }
running_jobs() { curl -s "$F/jobs/overview" | jq '[.jobs[]? | select(.state=="RUNNING")] | length'; }

if [ "$(running_jobs 2>/dev/null || echo 0)" -lt 6 ]; then
  echo "== make dev STREAM=1"
  STREAM=1 scripts/dev.sh up >/dev/null 2>&1 || { echo "make dev STREAM=1 failed (scripts/dev.sh logs)"; exit 1; }
fi
six() { [ "$(running_jobs)" -ge 6 ]; }
check "six Flink jobs RUNNING" wait_for 180 six

KEY=$(jq -r .token .dev/alice.json)
curl -s -c $C -H 'Content-Type: application/json' -d '{"login":"alice","password":"alice-password-123"}' "$A/api/auth/login" >/dev/null
ENV=$(get /api/environments | jq -r '.[0].name')
RUN=$(head -c3 /dev/urandom | od -An -tx1 | tr -d ' \n')
WEB=e2e-$RUN-web API=e2e-$RUN-api
fx() { python3 tests/stream_fixture.py --endpoint "$I" --key "$KEY" --run "$RUN" "$@"; }
echo "== run $RUN (environment $ENV)"

echo "== service graph"
fx graph --count 40 --errors 4
edge() { get "/api/servicegraph?range=15m&env=$ENV&service=$API&depth=2" | jq -c --arg s "$1" --arg t "$2" '[.edges[] | select(.source==$s and .target==$t) | {calls, errors, connection_type}][0] // {}'; }
exact() { [ "$(edge "$WEB" "$API")" = '{"calls":40,"errors":4,"connection_type":"rpc"}' ]; }
check "web -> api paired from CLIENT+SERVER spans: exactly 40 calls, 4 errors" wait_for 150 exact
check "api -> items database edge (db.namespace)" [ "$(edge "$API" items | jq -c '[.calls, .connection_type]')" = '[40,"database"]' ]
check "user -> web entry edge" [ "$(edge user "$WEB" | jq .calls)" = 40 ]
check "edge time series" [ "$(get "/api/servicegraph/edge?source=$WEB&target=$API&type=rpc&range=15m&env=$ENV" | jq '.totals.calls // .total.calls // 0')" = 40 ]

echo "== crash: TaskManager killed, jobs restore from the last checkpoint and replay"
"${compose[@]}" kill flink-taskmanager >/dev/null 2>&1
"${compose[@]}" start flink-taskmanager >/dev/null 2>&1
check "jobs RUNNING again after the crash" wait_for 240 six
sleep 75 # replayed records flushed (30 s) and written
check "replay converges: still exactly 40 calls, 4 errors (absolute upserts, no double count)" exact

echo "== SLO"
slo=$(curl -s -b $C -H 'Content-Type: application/json' -d "{\"name\":\"e2e $RUN availability\",\"environment\":\"$ENV\",\"service\":\"$API\",\"operation\":\"*\",\"sli\":\"availability\",\"objective\":0.99,\"window_days\":7}" "$A/api/slos")
SLO=$(echo "$slo" | jq -r .id)
check "SLO created ($SLO)" [ -n "$SLO" ] && [ "$SLO" != null ]
slo_counts() { [ "$(get "/api/slos/$SLO?range=1h" | jq -c '[.status.total, .status.bad]')" = '[40,4]' ]; }
check "SLI counts the 40 SERVER spans, 4 bad" wait_for 120 slo_counts
st=$(get "/api/slos/$SLO?range=1h" | jq -r .status.state)
check "10% errors against a 99% objective is not ok ($st)" [ "$st" = exhausted ] || [ "$st" = breaching ]
check "latency threshold must be a histogram bound (30 ms -> 400)" [ "$(curl -s -o /dev/null -w '%{http_code}' -b $C -H 'Content-Type: application/json' -d "{\"environment\":\"$ENV\",\"service\":\"$API\",\"operation\":\"*\",\"sli\":\"latency\",\"latency_threshold_ms\":30,\"objective\":0.9,\"window_days\":7}" "$A/api/slos/preview")" = 400 ]

echo "== log patterns"
fx logs --count 60
patterns() { get "/api/logs/patterns?range=15m&env=$ENV&service=$API" | jq -c '[.patterns[] | .count] | sort'; }
three() { [ "$(patterns)" = '[20,20,20]' ]; }
check "60 lines from 3 templates -> 3 patterns of 20" wait_for 150 three
masked() { ! get "/api/logs/patterns?range=15m&env=$ENV&service=$API" | jq -r '.patterns[] | .template + " " + .example' | grep -Eq '[0-9]{3,}'; }
check "templates and examples carry no raw numbers" masked

echo "== retry storm"
for _ in 1 2 3; do fx retry --count 15; sleep 20; done
storm() { [ "$(get "/api/failure-patterns?range=15m&env=$ENV&kind=retry_storm&service=$WEB" | jq '[.patterns[] | select(.caller=="'"$WEB"'" and .callee=="'"$API"'")] | length')" -ge 1 ]; }
check "retry storm $WEB -> $API reported" wait_for 240 storm
conf=$(get "/api/failure-patterns?range=15m&env=$ENV&kind=retry_storm&service=$WEB" | jq -r '[.patterns[] | select(.caller=="'"$WEB"'")][0].confidence')
check "confirmed by http.request.resend_count ($conf)" [ "$conf" = confirmed ]

echo "== deployment"
fx version --version 1.0.0 --count 200 --latency-ms 20
for _ in $(seq 1 8); do
  fx version --version 1.0.0 --count 80 --latency-ms 20
  fx version --version 2.0.0 --count 80 --latency-ms 90 --deprecated
  sleep 30
done &
traffic=$!
deploy() { get "/api/deployments?range=1h&env=$ENV&service=$API" | jq -c '[.[] | select(.version=="2.0.0") | .previous_version][0]'; }
detected() { [ "$(deploy)" = '"1.0.0"' ]; }
check "new service.version detected as a deployment 1.0.0 -> 2.0.0" wait_for 180 detected
DEP=$(get "/api/deployments?range=1h&env=$ENV&service=$API" | jq -r '[.[] | select(.version=="2.0.0")][0].id')
verdict() { [ "$(get "/api/deployments/$DEP" | jq -r .verdict)" = regression ]; }
check "verdict regression at the 5 minute checkpoint (p50 20 ms -> 90 ms), even after the traffic stops" wait_for 600 verdict
check "compared with the concurrent previous version (canary)" [ "$(get "/api/deployments/$DEP" | jq -r .comparison)" = concurrent ]
wait $traffic

echo "== schema"
learned() { get "/api/schema/attributes?env=$ENV&service=$API&signal=traces" | jq -e '[.subjects[].attributes[].attribute] | index("http.route")' >/dev/null; }
check "learned schema of $API has http.route" wait_for 120 learned
dep() { get "/api/schema/attributes?env=$ENV&service=$API&signal=traces" | jq -r '[.subjects[].attributes[] | select(.attribute=="http.status_code") | .semconv.status][0]'; }
check "deprecated http.status_code flagged with its replacement ($(dep))" [ "$(dep)" = deprecated ]

echo "== isolation"
OTHER=e2e$RUN
curl -s -c $C2 -H 'Content-Type: application/json' -d "{\"email\":\"$OTHER@example.com\",\"username\":\"$OTHER\",\"password\":\"other-password-123\"}" "$A/api/auth/signup" >/dev/null
curl -s -c $C2 -b $C2 -H 'Content-Type: application/json' -d "{\"login\":\"$OTHER\",\"password\":\"other-password-123\"}" "$A/api/auth/login" >/dev/null
# make dev shares one tenant sub-stack between accounts (README), so the
# service graph's VictoriaTraces fallback is shared here; the stream tables
# must not be: the other account must not get a "stream" graph.
check "another account has no stream service graph (source $(curl -s -b $C2 "$A/api/servicegraph?range=1h" | jq -r .source))" [ "$(curl -s -b $C2 "$A/api/servicegraph?range=1h" | jq -r .source)" != stream ]
leak=$(for p in "/api/logs/patterns?range=1h" "/api/failure-patterns?range=1h" "/api/deployments?range=1h" "/api/schema/changes?range=1h" "/api/slos"; do curl -s -b $C2 "$A$p"; done | grep -c "$RUN")
check "another account sees none of this run's data" [ "$leak" = 0 ]
check "another account gets 404 for this run's SLO" [ "$(curl -s -o /dev/null -w '%{http_code}' -b $C2 "$A/api/slos/$SLO")" = 404 ]
check "another account gets 404 for this run's deployment" [ "$(curl -s -o /dev/null -w '%{http_code}' -b $C2 "$A/api/deployments/$DEP")" = 404 ]

curl -s -o /dev/null -b $C -H 'Content-Type: application/json' -X DELETE "$A/api/slos/$SLO"
echo; echo "stream: $passes passed, $fails failed"
[ "$fails" = 0 ]
