#!/usr/bin/env bash
# Go + eBPF zero-code: Go app without SDK, observed by Beyla 3.40 (eBPF) in the
# same container PID namespace (--pid=container:...), exporting OTLP
# straight to nochaos. Beyla 2.x does not work on kernel 7.2.
source "$(dirname "$0")/../lib/common.sh"
cd "$(dirname "$0")"
BEYLA_IMAGE="${BEYLA_IMAGE:-grafana/beyla:3.40.0}"
infra_up
build qa-langs/go-ebpf-app ebpf-app
svc="ql-go-ebpf-$RUN_ID"; name=ql-go-ebpf; dir="$QA_LANGS/go/results/ebpf-beyla"
mkdir -p "$dir"; rm -f "$dir"/*.png
log "go/ebpf-beyla -> service $svc"
docker rm -f "$name" ql-beyla >/dev/null 2>&1 || true
docker run -d --name "$name" --network "$NET" -e OTEL_SERVICE_NAME="$svc" -e OTEL_RESOURCE_ATTRIBUTES=service.version=1.0.0,service.namespace=qa-langs qa-langs/go-ebpf-app >/dev/null
envf=$(mktemp -p "$QA_SCRATCH" envXXXX)
cat > "$envf" <<EOT
OTEL_EXPORTER_OTLP_ENDPOINT=$OOP_INGEST
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer $OOP_TOKEN
BEYLA_OPEN_PORT=8080
BEYLA_OTEL_METRICS_FEATURES=application
BEYLA_METRICS_INTERVAL=5s
BEYLA_BPF_BATCH_TIMEOUT=500ms
BEYLA_TRACES_BATCH_TIMEOUT=500ms
EOT
docker run -d --name ql-beyla --privileged --pid="container:$name" --env-file "$envf" "$BEYLA_IMAGE" >/dev/null
rm -f "$envf"
for _ in $(seq 60); do docker logs ql-beyla 2>&1 | grep -qiE "instrumenting process|new process|instrumented" && break; sleep 2; done
docker logs ql-beyla 2>&1 | grep -iE "instrument" | head -3
wait_ready "$name"
WARMUP_S=5 traffic "$name" "$dir/traffic.txt" | tee "$dir/traffic-summary.txt"
sleep "$FLUSH_S"
docker logs ql-beyla > "$dir/beyla.log" 2>&1; sed -i "s/$OOP_TOKEN/<OOP_TOKEN>/g" "$dir/beyla.log"
finish "$name" "$dir"
docker rm -f ql-beyla >/dev/null
verify --service "$svc" --lang go --method ebpf-beyla --dir "$dir" --no-logs --no-exception | tee "$dir/verify.log"
