# infra
Infrastructure > Hosts and Kubernetes. Sends hostmetrics-shaped and kubeletstats/k8s_cluster-shaped OTLP metrics with exact values (the same names and units the collector receivers emit), then checks the host list, host detail, the cluster, nodes, pods and workloads, and the screens. The real agents are exercised by onboarding/linux-hosts and onboarding/kubernetes-cluster.
