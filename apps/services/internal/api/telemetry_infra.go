package api

import (
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"
)

// Infrastructure views (docs/decisions.md D28) over metrics sent by the OpenTelemetry
// Collector: hostmetrics for hosts, kubeletstats + k8s_cluster for
// Kubernetes. Names follow VictoriaMetrics -opentelemetry.usePrometheusNaming.

// Host and cluster names are label values; anything else is refused.
var infraName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.:\-]{0,252}$`)

type HostRow struct {
	Host     string  `json:"host"`
	OS       string  `json:"os"`
	Env      string  `json:"environment"`
	CPU      float64 `json:"cpu"`       // utilization 0..1
	Memory   float64 `json:"memory"`    // utilization 0..1
	MemTotal float64 `json:"mem_total"` // bytes
	Disk     float64 `json:"disk"`      // worst filesystem utilization 0..1
	Load1    float64 `json:"load1"`
	CPUs     float64 `json:"cpus"`
	NetRx    float64 `json:"net_rx"` // bytes/s
	NetTx    float64 `json:"net_tx"`
	LastSeen int64   `json:"last_seen"` // unix seconds
	Up       bool    `json:"up"`
}

func lastOver(metric, sel string) string {
	if strings.HasPrefix(metric, "{") { // a name matcher such as nodeReady
		return fmt.Sprintf(`last_over_time(%s,%s}[5m])`, strings.TrimSuffix(metric, "}"), sel)
	}
	return fmt.Sprintf(`last_over_time(%s{%s}[5m])`, metric, sel)
}

func hostQueries(sel string) []queryJob {
	return []queryJob{
		{name: "cpu", q: `1 - avg by (host_name) (` + lastOver("system_cpu_utilization_ratio", sel+`,state="idle"`) + `)`},
		{name: "mem", q: `avg by (host_name) (` + lastOver("system_memory_utilization_ratio", sel+`,state="used"`) + `)`},
		// The memory states do not add up to the total: hostmetrics reports
		// used as total minus available, so used+free+cached exceeded it
		// (32.7 GiB on a 30.5 GiB host). used / utilization(used) is exact;
		// without the utilization metric, the states minus slab.
		{name: "memtotal", q: `(sum by (host_name) (` + lastOver("system_memory_usage_bytes", sel+`,state="used"`) + `) / max by (host_name) (` +
			lastOver("system_memory_utilization_ratio", sel+`,state="used"`) + `)) or sum by (host_name) (` + lastOver("system_memory_usage_bytes", sel+`,state!~"slab_.*"`) + `)`},
		{name: "disk", q: `max by (host_name) (` + lastOver("system_filesystem_utilization_ratio", sel) + `)`},
		{name: "load1", q: `max by (host_name) (` + lastOver("system_cpu_load_average_1m", sel) + `)`},
		{name: "cpus", q: `max by (host_name) (` + lastOver("system_cpu_logical_count", sel) + `)`},
		{name: "rx", q: `sum by (host_name) (rate(system_network_io_bytes_total{` + sel + `,direction="receive"}[5m]))`},
		{name: "tx", q: `sum by (host_name) (rate(system_network_io_bytes_total{` + sel + `,direction="transmit"}[5m]))`},
		// tlast_over_time (VictoriaMetrics) gives when each host last reported.
		{name: "seen", q: `max by (host_name, os_type, deployment_environment_name) (tlast_over_time(system_memory_usage_bytes{` + sel + `}[RANGE]))`},
	}
}

func (s *Server) infraHosts(w http.ResponseWriter, r *http.Request, sess Session) {
	window, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	envList, ok := queryEnvs(w, r)
	if !ok {
		return
	}
	sel := withEnv(`host_name!=""`, envList)
	jobs := hostQueries(sel)
	for i := range jobs {
		jobs[i].q = regexpRange.ReplaceAllString(jobs[i].q, window)
	}
	now := time.Now()
	res, err := s.runAll(r.Context(), sess.TenantID, jobs, now, rng, 0)
	if err != nil {
		s.backendError(w, "metrics", err)
		return
	}
	writeJSON(w, http.StatusOK, mergeHosts(res, now))
}

var regexpRange = regexp.MustCompile(`RANGE`)

// mergeHosts joins the per-metric results into one row per host (pure, tested).
func mergeHosts(res map[string][]promSample, now time.Time) []HostRow {
	rows := map[string]*HostRow{}
	get := func(h string) *HostRow {
		if rows[h] == nil {
			rows[h] = &HostRow{Host: h}
		}
		return rows[h]
	}
	for _, smp := range res["seen"] {
		h := get(smp.Metric["host_name"])
		h.OS, h.Env = smp.Metric["os_type"], smp.Metric["deployment_environment_name"]
		if ts := int64(sampleValue(smp.Value)); ts > h.LastSeen {
			h.LastSeen = ts
		}
	}
	set := map[string]func(*HostRow, float64){
		"cpu": func(h *HostRow, v float64) { h.CPU = v }, "mem": func(h *HostRow, v float64) { h.Memory = v },
		"memtotal": func(h *HostRow, v float64) { h.MemTotal = v }, "disk": func(h *HostRow, v float64) { h.Disk = v },
		"load1": func(h *HostRow, v float64) { h.Load1 = v }, "cpus": func(h *HostRow, v float64) { h.CPUs = v },
		"rx": func(h *HostRow, v float64) { h.NetRx = v }, "tx": func(h *HostRow, v float64) { h.NetTx = v },
	}
	for name, f := range set {
		for _, smp := range res[name] {
			if hn := smp.Metric["host_name"]; hn != "" {
				f(get(hn), sampleValue(smp.Value))
			}
		}
	}
	out := make([]HostRow, 0, len(rows))
	for _, h := range rows {
		if h.Host == "" {
			continue
		}
		h.Up = h.LastSeen > 0 && now.Unix()-h.LastSeen < 180
		out = append(out, *h)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Up != out[j].Up {
			return !out[i].Up // hosts that stopped reporting first
		}
		return out[i].CPU > out[j].CPU || (out[i].CPU == out[j].CPU && out[i].Host < out[j].Host)
	})
	return out
}

func seriesOf(res []promSample, name func(map[string]string) string) []Series {
	out := []Series{}
	for _, smp := range res {
		sr := Series{Name: name(smp.Metric), Points: [][2]float64{}}
		for _, v := range smp.Values {
			ts, _ := v[0].(float64)
			sr.Points = append(sr.Points, [2]float64{ts, sampleValue(v)})
		}
		out = append(out, sr)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

func (s *Server) infraHost(w http.ResponseWriter, r *http.Request, sess Session) {
	window, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	host := r.PathValue("host")
	if !infraName.MatchString(host) {
		writeError(w, http.StatusBadRequest, "invalid host name")
		return
	}
	envList, ok := queryEnvs(w, r)
	if !ok {
		return
	}
	sel := withEnv(`host_name=`+promLabel(host), envList)
	step := stepFor(rng)
	sw := fmt.Sprintf("%ds", int(step.Seconds()))
	jobs := []queryJob{
		{name: "cpu", range_: true, q: `1 - avg(system_cpu_utilization_ratio{` + sel + `,state="idle"})`},
		{name: "cpu_state", range_: true, q: `avg by (state) (system_cpu_utilization_ratio{` + sel + `,state=~"user|system|iowait|steal"})`},
		{name: "mem", range_: true, q: `avg(system_memory_utilization_ratio{` + sel + `,state="used"})`},
		{name: "load", range_: true, q: `label_replace(max(system_cpu_load_average_1m{` + sel + `}), "w", "1m", "", "") or label_replace(max(system_cpu_load_average_5m{` + sel + `}), "w", "5m", "", "") or label_replace(max(system_cpu_load_average_15m{` + sel + `}), "w", "15m", "", "")`},
		{name: "net", range_: true, q: `sum by (direction) (rate(system_network_io_bytes_total{` + sel + `}[` + sw + `]))`},
		{name: "diskio", range_: true, q: `sum by (direction) (rate(system_disk_io_bytes_total{` + sel + `}[` + sw + `]))`},
		{name: "fs", q: `max by (mountpoint, type) (` + lastOver("system_filesystem_utilization_ratio", sel) + `)`},
		{name: "fs_size", q: `sum by (mountpoint) (` + lastOver("system_filesystem_usage_bytes", sel) + `)`},
	}
	res, err := s.runAll(r.Context(), sess.TenantID, jobs, time.Now(), rng, step)
	if err != nil {
		s.backendError(w, "metrics", err)
		return
	}
	type fsRow struct {
		Mount string  `json:"mountpoint"`
		Type  string  `json:"type"`
		Used  float64 `json:"utilization"`
		Size  float64 `json:"size"`
	}
	sizes := map[string]float64{}
	for _, smp := range res["fs_size"] {
		sizes[smp.Metric["mountpoint"]] = sampleValue(smp.Value)
	}
	fs := []fsRow{}
	for _, smp := range res["fs"] {
		fs = append(fs, fsRow{Mount: smp.Metric["mountpoint"], Type: smp.Metric["type"], Used: sampleValue(smp.Value), Size: sizes[smp.Metric["mountpoint"]]})
	}
	sort.Slice(fs, func(i, j int) bool { return fs[i].Used > fs[j].Used })
	label := func(k string) func(map[string]string) string {
		return func(m map[string]string) string {
			if m[k] == "" {
				return "value"
			}
			return m[k]
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"host": host, "range": window, "step_seconds": int(step.Seconds()),
		"cpu": seriesOf(res["cpu"], label("")), "cpu_state": seriesOf(res["cpu_state"], label("state")),
		"memory": seriesOf(res["mem"], label("")), "load": seriesOf(res["load"], label("w")),
		"network": seriesOf(res["net"], label("direction")), "disk_io": seriesOf(res["diskio"], label("direction")),
		"filesystems": fs,
	})
}

type NodeRow struct {
	Cluster  string  `json:"cluster"`
	Node     string  `json:"node"`
	Ready    bool    `json:"ready"`
	CPU      float64 `json:"cpu"` // cores in use
	MemUsed  float64 `json:"mem_used"`
	MemTotal float64 `json:"mem_total"`
	Pods     int     `json:"pods"`
}

type PodRow struct {
	Cluster   string  `json:"cluster"`
	Namespace string  `json:"namespace"`
	Pod       string  `json:"pod"`
	Node      string  `json:"node"`
	Phase     string  `json:"phase"`
	CPU       float64 `json:"cpu"`
	Memory    float64 `json:"memory"`
	Restarts  float64 `json:"restarts"`
}

type WorkloadRow struct {
	Cluster   string  `json:"cluster"`
	Namespace string  `json:"namespace"`
	Kind      string  `json:"kind"`
	Name      string  `json:"name"`
	Desired   float64 `json:"desired"`
	Available float64 `json:"available"`
}

// nodeReady matches the k8s_cluster receiver's k8s.node.condition_ready
// under both names it gets: unit "1" makes it ..._ratio with Prometheus
// naming (the real receiver), no unit leaves it bare (older collectors).
const nodeReady = `{__name__=~"k8s_node_condition_ready(_ratio)?"}`

// Pod phase values of the k8s_cluster receiver.
var podPhases = map[int]string{1: "Pending", 2: "Running", 3: "Succeeded", 4: "Failed", 5: "Unknown"}

func (s *Server) infraKubernetes(w http.ResponseWriter, r *http.Request, sess Session) {
	window, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	envList, ok := queryEnvs(w, r)
	if !ok {
		return
	}
	sel := `k8s_cluster_name!=""`
	// The cluster picker lists every cluster, whichever one is selected.
	allClusters := withEnv(sel, envList)
	if c := r.URL.Query().Get("cluster"); c != "" {
		if !infraName.MatchString(c) {
			writeError(w, http.StatusBadRequest, "invalid cluster name")
			return
		}
		sel = `k8s_cluster_name=` + promLabel(c)
	}
	sel = withEnv(sel, envList)
	by := func(labels string) string { return "max by (k8s_cluster_name, " + labels + ") " }
	jobs := []queryJob{
		{name: "clusters", q: `count by (k8s_cluster_name) (` + lastOver(nodeReady, allClusters) + `)`},
		{name: "node_ready", q: by("k8s_node_name") + "(" + lastOver(nodeReady, sel) + ")"},
		{name: "node_cpu", q: by("k8s_node_name") + "(" + lastOver("k8s_node_cpu_usage", sel) + ")"},
		{name: "node_mem", q: by("k8s_node_name") + "(" + lastOver("k8s_node_memory_working_set_bytes", sel) + ")"},
		{name: "node_avail", q: by("k8s_node_name") + "(" + lastOver("k8s_node_memory_available_bytes", sel) + ")"},
		{name: "phase", q: by("k8s_namespace_name, k8s_pod_name, k8s_node_name") + "(" + lastOver("k8s_pod_phase", sel) + ")"},
		{name: "pod_cpu", q: by("k8s_namespace_name, k8s_pod_name") + "(" + lastOver("k8s_pod_cpu_usage", sel) + ")"},
		{name: "pod_mem", q: by("k8s_namespace_name, k8s_pod_name") + "(" + lastOver("k8s_pod_memory_working_set_bytes", sel) + ")"},
		{name: "restarts", q: `sum by (k8s_cluster_name, k8s_namespace_name, k8s_pod_name) (increase(k8s_container_restarts{` + sel + `}[` + window + `]))`},
		{name: "deploy_desired", q: by("k8s_namespace_name, k8s_deployment_name") + "(" + lastOver("k8s_deployment_desired", sel) + ")"},
		{name: "deploy_avail", q: by("k8s_namespace_name, k8s_deployment_name") + "(" + lastOver("k8s_deployment_available", sel) + ")"},
		{name: "sts_desired", q: by("k8s_namespace_name, k8s_statefulset_name") + "(" + lastOver("k8s_statefulset_desired_pods", sel) + ")"},
		{name: "sts_ready", q: by("k8s_namespace_name, k8s_statefulset_name") + "(" + lastOver("k8s_statefulset_ready_pods", sel) + ")"},
		{name: "ds_desired", q: by("k8s_namespace_name, k8s_daemonset_name") + "(" + lastOver("k8s_daemonset_desired_scheduled_nodes", sel) + ")"},
		{name: "ds_ready", q: by("k8s_namespace_name, k8s_daemonset_name") + "(" + lastOver("k8s_daemonset_ready_nodes", sel) + ")"},
	}
	res, err := s.runAll(r.Context(), sess.TenantID, jobs, time.Now(), rng, 0)
	if err != nil {
		s.backendError(w, "metrics", err)
		return
	}
	writeJSON(w, http.StatusOK, mergeKubernetes(res))
}

// mergeKubernetes builds the cluster view from the query results (pure, tested).
func mergeKubernetes(res map[string][]promSample) map[string]any {
	clusters := []string{}
	for _, smp := range res["clusters"] {
		clusters = append(clusters, smp.Metric["k8s_cluster_name"])
	}
	sort.Strings(clusters)

	nodes := map[string]*NodeRow{}
	node := func(m map[string]string) *NodeRow {
		k := m["k8s_cluster_name"] + "/" + m["k8s_node_name"]
		if nodes[k] == nil {
			nodes[k] = &NodeRow{Cluster: m["k8s_cluster_name"], Node: m["k8s_node_name"]}
		}
		return nodes[k]
	}
	for _, smp := range res["node_ready"] {
		node(smp.Metric).Ready = sampleValue(smp.Value) == 1
	}
	for _, smp := range res["node_cpu"] {
		node(smp.Metric).CPU = sampleValue(smp.Value)
	}
	for _, smp := range res["node_mem"] {
		node(smp.Metric).MemUsed = sampleValue(smp.Value)
	}
	for _, smp := range res["node_avail"] {
		n := node(smp.Metric)
		n.MemTotal = n.MemUsed + sampleValue(smp.Value)
	}

	pods := map[string]*PodRow{}
	pod := func(m map[string]string) *PodRow {
		k := m["k8s_cluster_name"] + "/" + m["k8s_namespace_name"] + "/" + m["k8s_pod_name"]
		if pods[k] == nil {
			pods[k] = &PodRow{Cluster: m["k8s_cluster_name"], Namespace: m["k8s_namespace_name"], Pod: m["k8s_pod_name"], Phase: "Unknown"}
		}
		return pods[k]
	}
	phaseCount := map[string]int{}
	for _, smp := range res["phase"] {
		p := pod(smp.Metric)
		p.Node = smp.Metric["k8s_node_name"]
		if ph, ok := podPhases[int(sampleValue(smp.Value))]; ok {
			p.Phase = ph
		}
		phaseCount[p.Phase]++
		if p.Phase == "Running" && p.Node != "" {
			node(map[string]string{"k8s_cluster_name": p.Cluster, "k8s_node_name": p.Node}).Pods++
		}
	}
	for _, smp := range res["pod_cpu"] {
		pod(smp.Metric).CPU = sampleValue(smp.Value)
	}
	for _, smp := range res["pod_mem"] {
		pod(smp.Metric).Memory = sampleValue(smp.Value)
	}
	// Restarts span the whole range, the other pod queries the last 5 minutes:
	// a pod deleted since (a rollout) only adds to the total, it is not listed
	// as an Unknown pod.
	restarts := 0.0
	for _, smp := range res["restarts"] {
		v := sampleValue(smp.Value)
		m := smp.Metric
		if p := pods[m["k8s_cluster_name"]+"/"+m["k8s_namespace_name"]+"/"+m["k8s_pod_name"]]; p != nil {
			p.Restarts = v
		}
		restarts += v
	}

	workloads := []WorkloadRow{}
	add := func(kind, nameLabel, desired, ready string) {
		have := map[string]float64{}
		for _, smp := range res[ready] {
			have[smp.Metric["k8s_cluster_name"]+"/"+smp.Metric["k8s_namespace_name"]+"/"+smp.Metric[nameLabel]] = sampleValue(smp.Value)
		}
		for _, smp := range res[desired] {
			m := smp.Metric
			workloads = append(workloads, WorkloadRow{Cluster: m["k8s_cluster_name"], Namespace: m["k8s_namespace_name"], Kind: kind, Name: m[nameLabel],
				Desired: sampleValue(smp.Value), Available: have[m["k8s_cluster_name"]+"/"+m["k8s_namespace_name"]+"/"+m[nameLabel]]})
		}
	}
	add("Deployment", "k8s_deployment_name", "deploy_desired", "deploy_avail")
	add("StatefulSet", "k8s_statefulset_name", "sts_desired", "sts_ready")
	add("DaemonSet", "k8s_daemonset_name", "ds_desired", "ds_ready")
	sort.Slice(workloads, func(i, j int) bool {
		gi, gj := workloads[i].Desired-workloads[i].Available, workloads[j].Desired-workloads[j].Available
		if gi != gj {
			return gi > gj // degraded first
		}
		return workloads[i].Namespace+workloads[i].Name < workloads[j].Namespace+workloads[j].Name
	})

	nodeList := []NodeRow{}
	ready := 0
	for _, n := range nodes {
		if n.Node == "" {
			continue
		}
		if n.Ready {
			ready++
		}
		nodeList = append(nodeList, *n)
	}
	sort.Slice(nodeList, func(i, j int) bool {
		return nodeList[i].Cluster+nodeList[i].Node < nodeList[j].Cluster+nodeList[j].Node
	})
	podList := []PodRow{}
	for _, p := range pods {
		if p.Pod != "" {
			podList = append(podList, *p)
		}
	}
	// Problems first, then the heaviest pods; the list is capped for the UI.
	sort.Slice(podList, func(i, j int) bool {
		bi, bj := podList[i].Phase != "Running" && podList[i].Phase != "Succeeded", podList[j].Phase != "Running" && podList[j].Phase != "Succeeded"
		if bi != bj {
			return bi
		}
		if podList[i].Restarts != podList[j].Restarts {
			return podList[i].Restarts > podList[j].Restarts
		}
		return podList[i].CPU > podList[j].CPU
	})
	if len(podList) > 300 {
		podList = podList[:300]
	}
	return map[string]any{
		"clusters": clusters, "nodes": nodeList, "pods": podList, "workloads": workloads,
		"summary": map[string]any{"nodes": len(nodeList), "nodes_ready": ready, "pods_by_phase": phaseCount, "restarts": restarts},
	}
}
