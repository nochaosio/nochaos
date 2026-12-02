package loadgen

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"go.opentelemetry.io/collector/pdata/ptrace"

	"github.com/nochaosio/nochaos/apps/services/internal/privacy"
)

// The demo's fake personal data must be caught by the built-in detectors.
func TestFakePIIIsDetected(t *testing.T) {
	m, _ := privacy.Compile(privacy.Policy{Rules: []privacy.Rule{
		{Name: "email", Detector: privacy.Email, Action: privacy.Mask, Enabled: true},
		{Name: "cpf", Detector: privacy.CPF, Action: privacy.Mask, Enabled: true},
	}})
	for i := 0; i < 200; i++ {
		s := "for " + fakeEmail() + " (CPF " + fakeCPF() + ")"
		if out, _ := m.String(s); out != "for [REDACTED:email] (CPF [REDACTED:cpf])" {
			t.Fatalf("%q -> %q", s, out)
		}
	}
}

// The simulated infrastructure must carry what the Infrastructure pages query.
func TestInfraSimShape(t *testing.T) {
	sim := newInfraSim()
	md := sim.build(15)
	names := map[string]bool{}
	hosts, pods := map[string]bool{}, 0
	rms := md.ResourceMetrics()
	for i := 0; i < rms.Len(); i++ {
		ra := rms.At(i).Resource().Attributes()
		if h, ok := ra.Get("host.name"); ok {
			hosts[h.Str()] = true
		}
		if _, ok := ra.Get("k8s.pod.name"); ok {
			pods++
		}
		ms := rms.At(i).ScopeMetrics().At(0).Metrics()
		for j := 0; j < ms.Len(); j++ {
			names[ms.At(j).Name()] = true
		}
	}
	for _, n := range []string{"system.cpu.utilization", "system.memory.utilization", "system.filesystem.utilization", "system.network.io",
		"system.cpu.load_average.1m", "k8s.pod.phase", "k8s.pod.cpu.usage", "k8s.node.condition_ready", "k8s.deployment.available", "k8s.container.restarts"} {
		if !names[n] {
			t.Errorf("missing %s", n)
		}
	}
	if len(hosts) != len(simHosts) || pods < 10 {
		t.Fatalf("hosts=%d pods=%d", len(hosts), pods)
	}
	// Counters only grow.
	before := sim.net["web-01receive"]
	sim.build(15)
	if sim.net["web-01receive"] <= before {
		t.Fatal("network counter must be cumulative")
	}
}

// The rollout timeline the deployments module relies on.
func TestCheckoutRollout(t *testing.T) {
	at := func(min int) time.Time { return time.Date(2026, 10, 9, 13, min, 0, 0, time.UTC) }
	prev, cur, share := checkoutRollout(at(5))
	if share != 0 || prev == cur {
		t.Fatalf("before the canary: %s %s %v", prev, cur, share)
	}
	if _, _, s := checkoutRollout(at(10)); s < 0.09 || s > 0.11 {
		t.Fatalf("canary starts at 10%%: %v", s)
	}
	if _, _, s := checkoutRollout(at(30)); s != 1 {
		t.Fatalf("rollout done: %v", s)
	}
	// Next hour ships a new version, and exactly one of two consecutive ones regresses.
	_, next, _ := checkoutRollout(at(5).Add(time.Hour))
	if next == cur || regressed(next) == regressed(cur) {
		t.Fatalf("versions %s %s", cur, next)
	}
	if versionFor("checkout", at(40), 0.99) != cur || versionFor("checkout", at(5), 0) != prev {
		t.Fatal("versionFor ignores the rollout")
	}
	if versionFor("payment", at(5), 0) != "3.1.4" || regressed("garbage") {
		t.Fatal("base versions")
	}
}

// The trace shape every stream module needs: versions, client/server pairs,
// retries during the incident, the breaker, and the order messages.
func TestTraceScenario(t *testing.T) {
	incidents = true
	defer func() { incidents = false }()
	incidentStart := time.Date(2026, 10, 9, 13, 40, 30, 0, time.UTC) // minute 0 of an incident
	td := buildTracesAt(400, "prod", incidentStart)
	kinds := map[ptrace.SpanKind]int{}
	versions := map[string]bool{}
	retries, links := 0, 0
	rss := td.ResourceSpans()
	for i := 0; i < rss.Len(); i++ {
		v, _ := rss.At(i).Resource().Attributes().Get("service.version")
		versions[v.Str()] = true
		spans := rss.At(i).ScopeSpans().At(0).Spans()
		for j := 0; j < spans.Len(); j++ {
			sp := spans.At(j)
			kinds[sp.Kind()]++
			if _, ok := sp.Attributes().Get("http.request.resend_count"); ok {
				retries++
			}
			links += sp.Links().Len()
		}
	}
	if kinds[ptrace.SpanKindServer] == 0 || kinds[ptrace.SpanKindClient] == 0 || kinds[ptrace.SpanKindProducer] == 0 || kinds[ptrace.SpanKindConsumer] != kinds[ptrace.SpanKindProducer] {
		t.Fatalf("kinds %v", kinds)
	}
	if retries == 0 || links != kinds[ptrace.SpanKindConsumer] || len(versions) < 4 {
		t.Fatalf("retries=%d links=%d versions=%v", retries, links, versions)
	}
	// Breaker open: checkout never calls payment.
	open := buildTracesAt(200, "prod", incidentStart.Add(2*time.Minute))
	rss = open.ResourceSpans()
	for i := 0; i < rss.Len(); i++ {
		spans := rss.At(i).ScopeSpans().At(0).Spans()
		for j := 0; j < spans.Len(); j++ {
			sp := spans.At(j)
			if p, ok := sp.Attributes().Get("peer.service"); ok && p.Str() == "payment" {
				if st, ok := sp.Attributes().Get("circuit_breaker.state"); !ok || st.Str() != "open" {
					t.Fatal("payment called while the breaker is open")
				}
			}
			if sp.Kind() == ptrace.SpanKindServer {
				if v, _ := rss.At(i).Resource().Attributes().Get("service.name"); v.Str() == "payment" {
					t.Fatal("payment served a request while the breaker is open")
				}
			}
		}
	}
}

// Incident-only log templates exist only during incidents.
func TestIncidentLogTemplate(t *testing.T) {
	incidents = true
	defer func() { incidents = false }()
	quiet := time.Date(2026, 10, 9, 13, 50, 0, 0, time.UTC)
	for i := 0; i < 300; i++ {
		if b, _ := logLine("payment", "INFO", quiet); strings.HasPrefix(b, "circuit open") {
			t.Fatal("incident template outside an incident")
		}
	}
	seen := false
	for i := 0; i < 300 && !seen; i++ {
		b, _ := logLine("payment", "INFO", quiet.Add(-10*time.Minute))
		seen = strings.HasPrefix(b, "circuit open")
	}
	if !seen {
		t.Fatal("no incident template during the incident")
	}
}

func TestBuildLLMTraces(t *testing.T) {
	td := buildLLMTraces(400, "prod", time.Now())
	ops, models, tokens := map[string]int{}, map[string]bool{}, 0
	rs := td.ResourceSpans()
	for i := 0; i < rs.Len(); i++ {
		ss := rs.At(i).ScopeSpans().At(0).Spans()
		for j := 0; j < ss.Len(); j++ {
			a := ss.At(j).Attributes()
			if v, ok := a.Get("gen_ai.operation.name"); ok {
				ops[v.Str()]++
			}
			if v, ok := a.Get("gen_ai.response.model"); ok {
				models[v.Str()] = true
			}
			if v, ok := a.Get("gen_ai.usage.input_tokens"); ok {
				tokens += int(v.Int())
				if r, ok := a.Get("gen_ai.usage.cache_read.input_tokens"); ok && r.Int() > v.Int() {
					t.Fatalf("cache reads above input: %d > %d", r.Int(), v.Int())
				}
			}
		}
	}
	for _, op := range []string{"invoke_agent", "chat", "execute_tool", "embeddings"} {
		if ops[op] == 0 {
			t.Fatalf("no %s spans: %v", op, ops)
		}
	}
	if len(models) < 4 || tokens == 0 {
		t.Fatalf("models %v tokens %d", models, tokens)
	}
}

func TestJourneyEventsWalkTheFunnelInOrder(t *testing.T) {
	seen := map[string][]string{}
	for i := 0; i < 40; i++ {
		for _, line := range bytes.Split(bytes.TrimSpace(journeyEvents("t")), []byte("\n")) {
			var ev map[string]any
			if err := json.Unmarshal(line, &ev); err != nil {
				t.Fatal(err)
			}
			u := ev["user_id"].(string)
			seen[u] = append(seen[u], ev["event_type"].(string))
		}
	}
	reached := map[string]int{}
	for u, steps := range seen {
		for i, typ := range steps {
			if typ != funnelSteps[i].typ {
				t.Fatalf("%s: step %d is %s, want %s (%v)", u, i, typ, funnelSteps[i].typ, steps)
			}
			reached[typ]++
		}
	}
	if reached["page.view"] < 100 || reached["cart.add"] == 0 || reached["checkout.completed"] == 0 || reached["cart.add"] >= reached["page.view"] {
		t.Fatalf("funnel shape: %v", reached)
	}
}
