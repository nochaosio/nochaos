# onboarding/kubernetes-cluster
"Kubernetes cluster": creates a kind cluster, runs the page's `kubectl create secret` line, builds `node.yaml` and `cluster.yaml` exactly as the page describes (the cluster name set to the run's), installs both opentelemetry-collector Helm releases, and checks Infrastructure > Kubernetes: the cluster, the node ready with CPU and memory, kube-system pods running, CoreDNS and kube-proxy workloads. `KEEP_KIND=1` keeps the cluster; `HELM_COLLECTOR_CHART` pins the chart version.


Against a local install (an ingestion URL on `localhost`, published on 127.0.0.1 only), the pods cannot reach it: `localhost` inside a pod is the pod. The test then starts a relay container (`SOCAT_IMAGE`) on the installation's Docker network and on the kind network (`KIND_NETWORK`), and points the files it applies at the relay. The page's text is checked as shown; only the address changes.
