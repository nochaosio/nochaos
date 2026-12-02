#!/usr/bin/env bash
# Lints and renders every chart with each of its values files in ci/, and
# checks the rendered manifests parse. No cluster needed.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
helm=${HELM:-helm}
# helm on the PATH, or through mise when only its shim is there.
if [ -z "${HELM:-}" ] && ! helm version >/dev/null 2>&1 && command -v mise >/dev/null; then helm="mise x helm@4.3.2 -- helm"; fi
out="$(mktemp -d)"; trap 'rm -rf "$out"' EXIT
$helm dependency build "$root/helm/nochaos" >/dev/null
for chart in "$root"/helm/*/; do
  name=$(basename "$chart")
  $helm lint "$chart" >/dev/null || { $helm lint "$chart"; exit 1; }
  values=("")
  for f in "$chart"ci/*-values.yaml; do [ -f "$f" ] && values+=("$f"); done
  for v in "${values[@]}"; do
    $helm template ci "$chart" ${v:+-f "$v"} > "$out/$name.yaml"
    python3 -c 'import sys, yaml; [d for d in yaml.safe_load_all(open(sys.argv[1]))]' "$out/$name.yaml"
    echo "ok  $name${v:+ ($(basename "$v"))} $(grep -c '^kind:' "$out/$name.yaml") objects"
  done
done

# Pod template annotations must not change between two renders of the same
# values: a checksum over random generated values (the Secret) made the first
# helm upgrade after an install restart every workload for nothing.
for i in 1 2; do $helm template ci "$root/helm/nochaos" | grep -E '^ +checksum/' > "$out/checksums$i"; done
if ! cmp -s "$out/checksums1" "$out/checksums2"; then
  echo "FAIL pod template checksums change between two renders of the same values:" >&2
  diff "$out/checksums1" "$out/checksums2" >&2 || true
  exit 1
fi
echo "ok  pod template checksums are stable across renders ($(sort -u "$out/checksums1" | wc -l) distinct)"

# A pod template must not carry the chart version: every chart release would
# restart every pod even when nothing in the pod changed.
$helm template ci "$root/helm/nochaos" > "$out/all.yaml"
python3 - "$out/all.yaml" <<'PY'
import sys, yaml
bad = []
for d in yaml.safe_load_all(open(sys.argv[1])):
    if not d or d.get("kind") not in ("Deployment", "StatefulSet", "DaemonSet", "Job"):
        continue
    labels = (d["spec"]["template"].get("metadata") or {}).get("labels") or {}
    if "helm.sh/chart" in labels:
        bad.append(f'{d["kind"]}/{d["metadata"]["name"]}')
if bad:
    sys.exit("FAIL pod templates with helm.sh/chart: " + ", ".join(bad))
print("ok  no pod template carries the chart version")
PY
