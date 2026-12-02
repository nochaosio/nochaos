#!/usr/bin/env bash
# qa/k8s-operator: kind + cert-manager + OpenTelemetry Operator injecting
# auto-instrumentation into real apps (Java, Python, Node.js, .NET, Go eBPF)
# + collectors via OpenTelemetryCollector CR, all sending to
# nochaos (environment qa-k8sop of the boutique-k8s account).
#
#   ./run.sh            brings everything up, generates load, verifies and deletes the cluster
#   KEEP=1 ./run.sh     keeps the cluster at the end
set -euo pipefail
cd "$(dirname "$0")"
export QA_SCRATCH="${QA_SCRATCH:-/tmp/claude-1000/-home-apolzek-Workdir-github-com-nochaosio/fce440a7-ebad-43a8-8d79-076d3ce5e19f/scratchpad/k8sop}"
export QA_ENV="${QA_ENV:-qa-k8sop}"
KIND_NAME="${KIND_NAME:-qa-operator}"
export KUBECONFIG="$QA_SCRATCH/kubeconfig"
HELM="${HELM:-mise exec helm@3 -- helm}"
CM="${CERT_MANAGER_VERSION:-v1.19.1}"
CHART="${OPERATOR_CHART:-0.129.0}"
mkdir -p "$QA_SCRATCH" results

# 1. API key (only the id goes to the ledger; the key in $QA_SCRATCH/$QA_ENV.env, 0600)
[ -f "$QA_SCRATCH/$QA_ENV.env" ] || node ../languages/lib/key.mjs up "$QA_ENV"
source "$QA_SCRATCH/$QA_ENV.env"
cleanup() {
  [ "${KEEP:-0}" = 1 ] || kind delete cluster --name "$KIND_NAME" --kubeconfig "$KUBECONFIG" || true
}
trap cleanup EXIT

# 2. portal snippet (without key) and screenshot
node lib/snippet.mjs >/dev/null

# 3. cluster + cert-manager + operator (Go enabled)
kind get clusters | grep -qx "$KIND_NAME" || kind create cluster --name "$KIND_NAME" --kubeconfig "$KUBECONFIG" --wait 180s
kubectl apply -f "https://github.com/cert-manager/cert-manager/releases/download/$CM/cert-manager.yaml" >/dev/null
kubectl -n cert-manager wait --for=condition=Available deployment --all --timeout=300s
$HELM repo add open-telemetry https://open-telemetry.github.io/opentelemetry-helm-charts >/dev/null 2>&1 || true
$HELM repo update open-telemetry >/dev/null
$HELM upgrade --install otel-operator open-telemetry/opentelemetry-operator --version "$CHART" \
  -n opentelemetry-operator-system --create-namespace \
  --set manager.collectorImage.repository=otel/opentelemetry-collector-k8s \
  --set admissionWebhooks.certManager.enabled=true \
  --set manager.autoInstrumentation.go.enabled=true --wait --timeout 6m

# 4. images of our own apps (frontend Node, inventory Flask, pricing Go)
for a in frontend inventory pricing aspnetapp; do
  docker build -q -t "qa-op/$a:2" "apps/$a" >/dev/null
  kind load docker-image "qa-op/$a:2" --name "$KIND_NAME" >/dev/null
done

# 5. secret (portal command + "token" key for the collectors), Instrumentation, collectors, apps
kubectl create ns shop --dry-run=client -o yaml | kubectl apply -f - >/dev/null
kubectl -n shop create secret generic nochaos \
  --from-literal=OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer%20$OOP_TOKEN" \
  --from-literal=token="$OOP_TOKEN" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
for i in $(seq 10); do kubectl -n shop apply -f manifests/10-instrumentation.yaml && break; sleep 6; done  # webhook warming up
kubectl -n shop apply -f manifests/30-collector.yaml
kubectl -n shop apply -f manifests/20-apps.yaml
kubectl -n shop wait --for=condition=Ready pod --all --timeout=600s
kubectl -n shop get pods -o custom-columns=POD:.metadata.name,INIT:.spec.initContainers[*].name,CONTAINERS:.spec.containers[*].name > results/injected-pods.txt
sleep 30

# 6. known load
kubectl -n shop delete job load --ignore-not-found >/dev/null
kubectl -n shop apply -f manifests/40-load.yaml
kubectl -n shop wait --for=condition=complete job/load --timeout=300s
kubectl -n shop logs job/load > results/load.txt
awk '{print $1, $3}' results/load.txt | sort | uniq -c

# 7. verification through the API + cropped screenshots
sleep 60
node lib/verify.mjs
