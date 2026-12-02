package api

import (
	"strings"
	"testing"
	"time"
)

func smp(v string, labels ...string) promSample {
	m := map[string]string{}
	for i := 0; i+1 < len(labels); i += 2 {
		m[labels[i]] = labels[i+1]
	}
	return promSample{Metric: m, Value: [2]any{float64(0), v}}
}

func TestMergeHosts(t *testing.T) {
	now := time.Unix(10_000, 0)
	res := map[string][]promSample{
		"seen": {smp("9990", "host_name", "web-1", "os_type", "linux", "deployment_environment_name", "production"),
			smp("5000", "host_name", "old-1", "os_type", "linux")},
		"cpu":  {smp("0.42", "host_name", "web-1"), smp("0.9", "host_name", "old-1")},
		"mem":  {smp("0.5", "host_name", "web-1")},
		"disk": {smp("0.81", "host_name", "web-1")},
		"rx":   {smp("1024", "host_name", "web-1")},
		"cpus": {smp("NaN", "host_name", "web-1")},
	}
	rows := mergeHosts(res, now)
	if len(rows) != 2 || rows[0].Host != "old-1" || rows[0].Up {
		t.Fatalf("hosts that stopped reporting come first: %+v", rows)
	}
	w := rows[1]
	if !w.Up || w.CPU != 0.42 || w.Memory != 0.5 || w.Disk != 0.81 || w.NetRx != 1024 || w.OS != "linux" || w.Env != "production" || w.CPUs != 0 {
		t.Fatalf("web-1: %+v", w)
	}
}

func TestMergeKubernetes(t *testing.T) {
	c := "k8s_cluster_name"
	res := map[string][]promSample{
		"clusters":   {smp("2", c, "prod")},
		"node_ready": {smp("1", c, "prod", "k8s_node_name", "n1"), smp("0", c, "prod", "k8s_node_name", "n2")},
		"node_mem":   {smp("1000", c, "prod", "k8s_node_name", "n1")},
		"node_avail": {smp("3000", c, "prod", "k8s_node_name", "n1")},
		"phase": {smp("2", c, "prod", "k8s_namespace_name", "shop", "k8s_pod_name", "api-1", "k8s_node_name", "n1"),
			smp("1", c, "prod", "k8s_namespace_name", "shop", "k8s_pod_name", "api-2", "k8s_node_name", "n2"),
			smp("9", c, "prod", "k8s_namespace_name", "shop", "k8s_pod_name", "weird", "k8s_node_name", "n2")},
		"pod_cpu": {smp("0.25", c, "prod", "k8s_namespace_name", "shop", "k8s_pod_name", "api-1")},
		"restarts": {smp("3", c, "prod", "k8s_namespace_name", "shop", "k8s_pod_name", "api-1"),
			smp("2", c, "prod", "k8s_namespace_name", "shop", "k8s_pod_name", "api-old")}, // deleted by a rollout
		"deploy_desired": {smp("3", c, "prod", "k8s_namespace_name", "shop", "k8s_deployment_name", "api"), smp("1", c, "prod", "k8s_namespace_name", "shop", "k8s_deployment_name", "web")},
		"deploy_avail":   {smp("1", c, "prod", "k8s_namespace_name", "shop", "k8s_deployment_name", "api"), smp("1", c, "prod", "k8s_namespace_name", "shop", "k8s_deployment_name", "web")},
	}
	out := mergeKubernetes(res)
	nodes := out["nodes"].([]NodeRow)
	if len(nodes) != 2 || !nodes[0].Ready || nodes[1].Ready || nodes[0].MemTotal != 4000 || nodes[0].Pods != 1 {
		t.Fatalf("nodes: %+v", nodes)
	}
	pods := out["pods"].([]PodRow)
	// Pending/unknown pods first, then restarts.
	if pods[0].Phase == "Running" || pods[len(pods)-1].Pod != "api-1" || pods[len(pods)-1].Restarts != 3 {
		t.Fatalf("pods order: %+v", pods)
	}
	for _, p := range pods {
		if p.Pod == "weird" && p.Phase != "Unknown" {
			t.Fatalf("unknown phase value: %+v", p)
		}
		if p.Pod == "api-old" {
			t.Fatalf("a pod with only restarts in range is listed: %+v", p)
		}
	}
	wl := out["workloads"].([]WorkloadRow)
	if wl[0].Name != "api" || wl[0].Available != 1 {
		t.Fatalf("degraded workloads first: %+v", wl)
	}
	sum := out["summary"].(map[string]any)
	if sum["nodes_ready"] != 1 || sum["restarts"] != 5.0 {
		t.Fatalf("summary: %+v", sum)
	}
}

func TestHostQueriesAreScoped(t *testing.T) {
	for _, j := range hostQueries(`host_name!="",deployment_environment_name="prod"`) {
		if !strings.Contains(j.q, `deployment_environment_name="prod"`) {
			t.Errorf("%s ignores the environment: %s", j.name, j.q)
		}
	}
	if !infraName.MatchString("ip-10-0-0-1.ec2.internal") || infraName.MatchString(`x"} or vector(1)`) || infraName.MatchString("") {
		t.Fatal("host name validation")
	}
}

// The real k8s_cluster receiver sends condition_ready with unit "1", which
// Prometheus naming turns into ..._ratio: both names must be read.
func TestLastOverNameMatcher(t *testing.T) {
	got := lastOver(nodeReady, `k8s_cluster_name="c"`)
	want := `last_over_time({__name__=~"k8s_node_condition_ready(_ratio)?",k8s_cluster_name="c"}[5m])`
	if got != want {
		t.Fatalf("got %s, want %s", got, want)
	}
	if got := lastOver("k8s_pod_phase", `a="b"`); got != `last_over_time(k8s_pod_phase{a="b"}[5m])` {
		t.Fatalf("plain metric: %s", got)
	}
}
