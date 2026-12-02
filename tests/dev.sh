#!/usr/bin/env bash
# make dev end to end: brings the Compose environment up with every module,
# then with a logs-only sub-stack, and checks services, flags, health, routes
# and data in both. Exits non-zero if any check failed.
#
#   tests/dev.sh        # needs Docker; leaves the logs-only environment running
set -uo pipefail
cd "$(dirname "$0")/.."
A=http://localhost:${OOP_DEV_APP_PORT:-18080}
I=http://localhost:${OOP_DEV_INGEST_PORT:-14318}
C=.dev/cookies
compose=(docker compose -f dev/compose.yaml --env-file .dev/env)
fails=0; passes=0
pass() { passes=$((passes + 1)); printf 'PASS  %s\n' "$*"; }
fail() { fails=$((fails + 1)); printf 'FAIL  %s\n' "$*"; }
check() { local name="$1"; shift; if "$@"; then pass "$name"; else fail "$name"; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' -b $C "$A$1"; }
wait_for() { local timeout=$1; shift; local t0=$(date +%s); until "$@"; do [ $(( $(date +%s) - t0 )) -ge "$timeout" ] && return 1; sleep 3; done; }
running() { "${compose[@]}" ps --status running --format '{{.Service}}' | sort | paste -sd' ' -; }
modules() { curl -s -b $C "$A/api/me" | jq -c '.modules | to_entries | map(select(.value) | .key) | sort'; }
health() { curl -s -b $C "$A/api/health" | jq -c '[.components[] | {(.component): .status}] | add'; }
# Inside the network through the redis container (busybox wget; always running).
inside() { "${compose[@]}" exec -T redis wget -qO- "$1" 2>/dev/null; }
logs_count() { inside 'http://logs:9428/select/logsql/stats_query?query=*%20|%20stats%20count()' | jq -r '.data.result[0].value[1] // 0'; }

echo "== every module"
t0=$(date +%s)
scripts/dev.sh up >/dev/null 2>&1 && pass "make dev up in $(( $(date +%s) - t0 ))s" || fail "make dev up failed (scripts/dev.sh logs)"
want="alerter api authz edge events events-gw flagd grafana jaeger loadgen logs mailpit metrics objstore pipeline portal postgres redis rum-collector tenant-router traces"
[ "$(running)" = "$want" ] && pass "21 services running" || fail "running: $(running)"
[ "$(modules)" = '["alerts","apm","events","infrastructure","logs","metrics","replay","rum","slo"]' ] && pass "every module on" || fail "modules: $(modules)"
[ "$(health)" = '{"metrics":"ok","traces":"ok","logs":"ok","events":"ok","grafana":"ok","jaeger":"ok"}' ] && pass "full tenant stack healthy" || fail "health: $(health)"
red() { [ "$(curl -s -b $C "$A/api/red/services?range=15m" | jq '[.services[]?] | length')" -gt 0 ]; }
check "RED from spanmetrics (edge -> authz -> pipeline -> router -> VictoriaMetrics)" wait_for 120 red
hosts() { [ "$(curl -s -b $C "$A/api/infra/hosts" | jq 'length')" -gt 0 ]; }
check "infrastructure hosts" wait_for 60 hosts
events() { [ "$(curl -s -b $C "$A/api/events/search?range=15m" | jq 'length')" -gt 0 ]; }
check "events in ClickHouse (events-gw -> router)" wait_for 60 events
check "traces searchable" [ "$(curl -s -b $C "$A/api/traces/services" | jq 'length')" -gt 0 ]
sessions() { [ "$(curl -s -b $C "$A/api/sessions?range=15m" | jq '.total')" -gt 0 ]; }
check "browser sessions indexed (edge -> authz -> rum-collector -> Postgres)" wait_for 120 sessions
sid=$(curl -s -b $C "$A/api/sessions?range=15m&status=closed" | jq -r '.sessions[0].session_id // empty')
check "session detail carries pages and counters, without a recording (no plan stores replay)" [ "$(curl -s -b $C "$A/api/sessions/$sid" | jq '(.page_views | length) > 0 and .replay == false and .counters.clicks > 0')" = true ]
vitals() { [ "$(curl -s -b $C "$A/api/rum/vitals?range=15m" | jq '.metrics | length')" -ge 3 ]; }
check "Web Vitals rollup (LCP, CLS, INP...) from the page views" wait_for 60 vitals
check "slowest pages ranked" [ "$(curl -s -b $C "$A/api/rum/pages?range=15m" | jq '.pages | length')" -gt 0 ]
check "the browser SDK is served by the portal" [ "$(code /sdk/nochaos.js)" = 200 ]
check "rum ingest without a key -> 401" [ "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' $I/v1/rum/events)" = 401 ]
check "rum preflight answered by the edge before authz (CORS)" [ "$(curl -s -o /dev/null -w '%{http_code}' -X OPTIONS -H 'Origin: https://shop.example.com' -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: authorization,content-type' $I/v1/rum/events)" = 200 ]
rkey=$(jq -r .token .dev/alice.json)
# The collector waits for the migrations and the bucket before it listens; a recreated container answers 503 from the edge until then.
bad_batch() { [ "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Authorization: Bearer $rkey" -H 'Content-Type: application/json' -d '{"session_id":"0f2f8b0c-1f2e-4a4a-9a1a-6f6b1b2c3d4e","seq":1,"events":[{"type":3,"timestamp":1}]}' $I/v1/rum/events)" = 400 ]; }
check "rum batch without a full snapshot -> 400" wait_for 60 bad_batch
share=$(curl -s -b $C -X POST -H 'Content-Type: application/json' -d '{"expires_in":"24h"}' "$A/api/sessions/$sid/share" | jq -r '.link.token // empty')
check "public share link plays without a session" [ "$(curl -s -o /dev/null -w '%{http_code}' "$A/api/public/sessions/$share/events")" = 200 ]
check "a bogus share token -> 404" [ "$(curl -s -o /dev/null -w '%{http_code}' "$A/api/public/sessions/nope/events")" = 404 ]
demo_port=18093; (scripts/dev.sh demo $demo_port >/dev/null 2>&1 &); sleep 1
demo_page() { curl -sf "http://localhost:$demo_port/" | grep -q "apiKey: '$rkey'" && ! curl -s "http://localhost:$demo_port/" | grep -q '__OOP_'; }
check "make dev-demo renders the page with the account key and the dev endpoints" wait_for 10 demo_page
pkill -f "http.server $demo_port" >/dev/null 2>&1 || true
check "Grafana and Jaeger through the API proxy" [ "$(code /grafana/api/health)$(code /jaeger/)" = 200200 ]
check "ingest without a key -> 401" [ "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' $I/v1/traces)" = 401 ]
check "ingest with a wrong key -> 401" [ "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Authorization: Bearer oop_bogus' -H 'Content-Type: application/json' -d '{}' $I/v1/traces)" = 401 ]
spoof=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'x-tenant-id: abcdefgh' -H 'Content-Type: application/json' -d '{}' $I/v1/traces)
check "client x-tenant-id without a key is refused ($spoof)" [ "$spoof" = 401 ]

echo "== logs only"
t0=$(date +%s)
scripts/dev.sh up logs >/dev/null 2>&1 && pass "switched to logs in $(( $(date +%s) - t0 ))s" || fail "make dev up logs failed"
want="api authz edge flagd grafana loadgen logs mailpit pipeline portal postgres redis tenant-router"
[ "$(running)" = "$want" ] && pass "only the logs sub-stack runs (logs, grafana)" || fail "running: $(running)"
only_logs() { [ "$(modules)" = '["logs"]' ]; }
check "only the logs module on" wait_for 30 only_logs
[ "$(health)" = '{"metrics":"disabled","traces":"disabled","logs":"ok","events":"disabled","grafana":"ok","jaeger":"disabled"}' ] && pass "sub-stack healthy, the rest disabled" || fail "health: $(health)"
check "account still active" [ "$(curl -s -b $C "$A/api/me" | jq -r .tenant.status)" = active ]
for p in /api/red/overview /api/infra/hosts /api/events/search /api/alerts /jaeger/ /api/servicegraph /api/deployments /api/failure-patterns /api/slos /api/rum/overview /api/sessions; do
  c=$(code $p); [ "$c" = 404 ] && pass "$p 404 (module off)" || fail "$p $c"
done
check "log patterns answer (logs module on)" [ "$(code /api/logs/patterns)" = 200 ]
check "Grafana up for the log explorer" [ "$(code /grafana/api/health)" = 200 ]
for p in /api/environments /api/tokens /api/usage /api/schema/changes; do c=$(code $p); [ "$c" = 200 ] && pass "core $p 200" || fail "core $p $c"; done
n0=$(logs_count)
more_logs() { [ "$(logs_count)" -gt "$n0" ]; }
check "logs keep arriving in VictoriaLogs ($n0 -> more)" wait_for 60 more_logs
dropped() { inside http://tenant-router:4318/metrics | grep -q 'oop_router_dropped_total{reason="not_deployed"}'; }
check "traces and metrics acknowledged and dropped by the router (not deployed)" wait_for 60 dropped

echo; echo "dev: $passes passed, $fails failed"
[ "$fails" = 0 ]
