# onboarding/k8s-operator
"Kubernetes operator": in a kind cluster installs cert-manager and the OpenTelemetry Operator (Helm), runs the page's secret command, applies its `Instrumentation` as shown, deploys two small HTTP apps annotated the way step 3 says (Node.js and Python, which the operator instruments with no code change), and checks their spans and RED in APM. `CERT_MANAGER_VERSION`, `HELM_OPERATOR_CHART` pin versions; `KEEP_KIND=1` keeps the cluster.


Against a local install (an ingestion URL on `localhost`, published on 127.0.0.1 only), the pods cannot reach it: `localhost` inside a pod is the pod. The test then starts a relay container (`SOCAT_IMAGE`) on the installation's Docker network and on the kind network (`KIND_NETWORK`), and points the files it applies at the relay. The page's text is checked as shown; only the address changes.
