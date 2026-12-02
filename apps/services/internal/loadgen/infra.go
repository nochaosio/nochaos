package loadgen

import (
	"fmt"
	"math"
	mrand "math/rand/v2"
	"sync"
	"time"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/pmetric"
)

// infraSim simulates what the OpenTelemetry Collector sends for hosts
// (hostmetrics) and Kubernetes (kubeletstats + k8s_cluster), with the same
// metric names, units and attributes, so the demo's Infrastructure pages
// run on the real queries.
type infraSim struct {
	mu    sync.Mutex
	start pcommon.Timestamp
	net   map[string]float64 // cumulative counters per host and direction
	disk  map[string]float64
	rest  map[string]int64 // container restarts per pod
}

func newInfraSim() *infraSim {
	return &infraSim{start: pcommon.NewTimestampFromTime(time.Now()), net: map[string]float64{}, disk: map[string]float64{}, rest: map[string]int64{}}
}

type simHost struct {
	name        string
	cpus        int
	memGB       float64
	cpu, mem    float64 // baseline utilization
	disk        float64
	netMBs      float64
	incidentCPU float64 // extra CPU during the payment incident
}

var simHosts = []simHost{
	{"web-01", 8, 16, 0.35, 0.55, 0.41, 6, 0.05},
	{"web-02", 8, 16, 0.32, 0.52, 0.39, 5.5, 0.05},
	{"payments-01", 4, 8, 0.28, 0.61, 0.47, 2, 0.55},
	{"db-01", 16, 64, 0.22, 0.78, 0.86, 12, 0.25},
}

type simPod struct {
	ns, workload, kind, node string
	replicas                 int
	cpu, memMB               float64
}

var simPods = []simPod{
	{"shop", "frontend", "Deployment", "", 3, 0.12, 180},
	{"shop", "checkout", "Deployment", "", 2, 0.2, 260},
	{"shop", "cart", "Deployment", "", 2, 0.08, 140},
	{"shop", "catalog", "Deployment", "", 2, 0.1, 210},
	{"payments", "payment", "Deployment", "", 3, 0.15, 300},
	{"data", "postgres", "StatefulSet", "", 1, 0.4, 1400},
	{"data", "redis", "StatefulSet", "", 1, 0.05, 120},
	{"platform", "otel-collector", "DaemonSet", "", 3, 0.03, 90},
}

var simNodes = []string{"ip-10-0-1-12", "ip-10-0-2-7", "ip-10-0-3-21"}

const simCluster = "demo-prod"

func jitter(v, pct float64) float64 { return math.Max(0, v*(1+(mrand.Float64()*2-1)*pct)) }

func gauge(ms pmetric.MetricSlice, name, unit string, v float64, attrs map[string]string) {
	m := ms.AppendEmpty()
	m.SetName(name)
	m.SetUnit(unit)
	dp := m.SetEmptyGauge().DataPoints().AppendEmpty()
	dp.SetTimestamp(pcommon.NewTimestampFromTime(time.Now()))
	dp.SetDoubleValue(v)
	for k, val := range attrs {
		dp.Attributes().PutStr(k, val)
	}
}

func (s *infraSim) sum(ms pmetric.MetricSlice, name, unit string, monotonic bool, v float64, attrs map[string]string) {
	m := ms.AppendEmpty()
	m.SetName(name)
	m.SetUnit(unit)
	sm := m.SetEmptySum()
	sm.SetIsMonotonic(monotonic)
	sm.SetAggregationTemporality(pmetric.AggregationTemporalityCumulative)
	dp := sm.DataPoints().AppendEmpty()
	dp.SetStartTimestamp(s.start)
	dp.SetTimestamp(pcommon.NewTimestampFromTime(time.Now()))
	dp.SetDoubleValue(v)
	for k, val := range attrs {
		dp.Attributes().PutStr(k, val)
	}
}

// build returns one batch for the elapsed interval (seconds since the last call).
func (s *infraSim) build(interval float64) pmetric.Metrics {
	s.mu.Lock()
	defer s.mu.Unlock()
	md := pmetric.NewMetrics()
	inc := incident()
	for _, h := range simHosts {
		rm := md.ResourceMetrics().AppendEmpty()
		rm.Resource().Attributes().PutStr("host.name", h.name)
		rm.Resource().Attributes().PutStr("os.type", "linux")
		ms := rm.ScopeMetrics().AppendEmpty().Metrics()
		busy := jitter(h.cpu, 0.15)
		if inc {
			busy = math.Min(0.97, busy+h.incidentCPU)
		}
		for c := 0; c < h.cpus; c++ {
			cpu := fmt.Sprint(c)
			b := jitter(busy, 0.1)
			if b > 0.99 {
				b = 0.99
			}
			gauge(ms, "system.cpu.utilization", "1", 1-b, map[string]string{"cpu": cpu, "state": "idle"})
			gauge(ms, "system.cpu.utilization", "1", b*0.7, map[string]string{"cpu": cpu, "state": "user"})
			gauge(ms, "system.cpu.utilization", "1", b*0.25, map[string]string{"cpu": cpu, "state": "system"})
			gauge(ms, "system.cpu.utilization", "1", b*0.05, map[string]string{"cpu": cpu, "state": "iowait"})
		}
		s.sum(ms, "system.cpu.logical.count", "{cpu}", false, float64(h.cpus), nil)
		load := busy * float64(h.cpus)
		gauge(ms, "system.cpu.load_average.1m", "{thread}", jitter(load, 0.1), nil)
		gauge(ms, "system.cpu.load_average.5m", "{thread}", jitter(load, 0.05), nil)
		gauge(ms, "system.cpu.load_average.15m", "{thread}", load, nil)
		total := h.memGB * (1 << 30)
		used := jitter(h.mem, 0.03)
		gauge(ms, "system.memory.utilization", "1", used, map[string]string{"state": "used"})
		s.sum(ms, "system.memory.usage", "By", false, total*used, map[string]string{"state": "used"})
		s.sum(ms, "system.memory.usage", "By", false, total*(1-used), map[string]string{"state": "free"})
		fs := map[string]string{"device": "/dev/nvme0n1p1", "mountpoint": "/", "type": "ext4", "mode": "rw"}
		gauge(ms, "system.filesystem.utilization", "1", h.disk, fs)
		s.sum(ms, "system.filesystem.usage", "By", false, 200*(1<<30)*h.disk, map[string]string{"device": fs["device"], "mountpoint": "/", "type": "ext4", "mode": "rw", "state": "used"})
		s.sum(ms, "system.filesystem.usage", "By", false, 200*(1<<30)*(1-h.disk), map[string]string{"device": fs["device"], "mountpoint": "/", "type": "ext4", "mode": "rw", "state": "free"})
		for _, dir := range []string{"receive", "transmit"} {
			k := h.name + dir
			s.net[k] += jitter(h.netMBs*(1<<20), 0.3) * interval
			s.sum(ms, "system.network.io", "By", true, s.net[k], map[string]string{"device": "eth0", "direction": dir})
		}
		for _, dir := range []string{"read", "write"} {
			k := h.name + dir
			s.disk[k] += jitter(h.netMBs*(1<<19), 0.4) * interval
			s.sum(ms, "system.disk.io", "By", true, s.disk[k], map[string]string{"device": "nvme0n1", "direction": dir})
		}
	}

	// Kubernetes: node and pod usage (kubeletstats) and state (k8s_cluster).
	nodeCPU := map[string]float64{}
	nodeMem := map[string]float64{}
	cluster := md.ResourceMetrics().AppendEmpty()
	cluster.Resource().Attributes().PutStr("k8s.cluster.name", simCluster)
	cms := cluster.ScopeMetrics().AppendEmpty().Metrics()
	for _, p := range simPods {
		available := p.replicas
		for i := 0; i < p.replicas; i++ {
			name := fmt.Sprintf("%s-%x", p.workload, 0x5f3a1+i*7919)
			if p.kind == "StatefulSet" {
				name = fmt.Sprintf("%s-%d", p.workload, i)
			}
			node := simNodes[i%len(simNodes)]
			phase := 2.0
			cpu, mem := jitter(p.cpu, 0.25), jitter(p.memMB, 0.08)*(1<<20)
			// The payment incident crash-loops one payment pod.
			if inc && p.workload == "payment" && i == 0 {
				phase = 1
				available--
				if mrand.IntN(2) == 0 {
					s.rest[name]++
				}
				cpu, mem = 0.01, 40<<20
			}
			nodeCPU[node] += cpu
			nodeMem[node] += mem
			rm := md.ResourceMetrics().AppendEmpty()
			ra := rm.Resource().Attributes()
			ra.PutStr("k8s.cluster.name", simCluster)
			ra.PutStr("k8s.namespace.name", p.ns)
			ra.PutStr("k8s.pod.name", name)
			ra.PutStr("k8s.node.name", node)
			ms := rm.ScopeMetrics().AppendEmpty().Metrics()
			gauge(ms, "k8s.pod.cpu.usage", "{cpu}", cpu, nil)
			gauge(ms, "k8s.pod.memory.working_set", "By", mem, nil)
			gauge(ms, "k8s.pod.phase", "", phase, nil)
			gauge(ms, "k8s.container.restarts", "{restart}", float64(s.rest[name]), map[string]string{})
		}
		attrs := map[string]string{"k8s.namespace.name": p.ns}
		switch p.kind {
		case "Deployment":
			attrs["k8s.deployment.name"] = p.workload
			gauge(cms, "k8s.deployment.desired", "{pod}", float64(p.replicas), attrs)
			gauge(cms, "k8s.deployment.available", "{pod}", float64(available), attrs)
		case "StatefulSet":
			attrs["k8s.statefulset.name"] = p.workload
			gauge(cms, "k8s.statefulset.desired_pods", "{pod}", float64(p.replicas), attrs)
			gauge(cms, "k8s.statefulset.ready_pods", "{pod}", float64(available), attrs)
		case "DaemonSet":
			attrs["k8s.daemonset.name"] = p.workload
			gauge(cms, "k8s.daemonset.desired_scheduled_nodes", "{node}", float64(p.replicas), attrs)
			gauge(cms, "k8s.daemonset.ready_nodes", "{node}", float64(available), attrs)
		}
	}
	for _, n := range simNodes {
		rm := md.ResourceMetrics().AppendEmpty()
		rm.Resource().Attributes().PutStr("k8s.cluster.name", simCluster)
		rm.Resource().Attributes().PutStr("k8s.node.name", n)
		ms := rm.ScopeMetrics().AppendEmpty().Metrics()
		const nodeMemTotal = 16 << 30
		used := nodeMem[n] + 1.2*(1<<30) // system daemons
		gauge(ms, "k8s.node.cpu.usage", "{cpu}", nodeCPU[n]+0.2, nil)
		gauge(ms, "k8s.node.memory.working_set", "By", used, nil)
		gauge(ms, "k8s.node.memory.available", "By", nodeMemTotal-used, nil)
		gauge(ms, "k8s.node.condition_ready", "1", 1, nil) // unit "1" like the real receiver
	}
	return md
}
