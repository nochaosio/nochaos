package llm

import (
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Run is one trace with GenAI calls: a request, an agent run, a job.
type Run struct {
	TraceID   string    `json:"trace_id"`
	Start     time.Time `json:"start"`
	Service   string    `json:"service"`
	Agent     string    `json:"agent,omitempty"`
	Calls     float64   `json:"calls"` // model calls
	Tools     float64   `json:"tool_calls"`
	Errors    float64   `json:"errors"`
	Tokens    Tokens    `json:"tokens"`
	CostUSD   float64   `json:"cost_usd"`
	LongestMs float64   `json:"longest_ms"`
	Models    []string  `json:"models"`
	Flags     []string  `json:"flags"`
}

// Loop is a tool an agent called over and over in one trace: the shape of an
// agent that does not converge (retrying, re-searching, ping-ponging).
type Loop struct {
	TraceID string  `json:"trace_id"`
	Tool    string  `json:"tool"`
	Count   float64 `json:"count"`
}

// RunsReport is the agent runs screen.
type RunsReport struct {
	Runs  []Run  `json:"runs"`
	Loops []Loop `json:"loops"`
	// Runaway counts runs over the model call threshold.
	Runaway        int `json:"runaway"`
	LoopToolCalls  int `json:"loop_tool_calls"`
	RunawayLLMCall int `json:"runaway_llm_calls"`
}

var tokenTotal = "math max(t0 default 0, t1 default 0) + max(t2 default 0, t3 default 0) as tok"

// RunsQuery finds the traces with the most tokens (by "tok") or the most
// model calls (by "llm_calls"). A run belongs to the service that ran the
// agent (its invoke_agent span), not to whichever service of the trace sorts
// last: a retriever's embedding call must not take the run from the API.
func RunsQuery(f Filter, order string, limit int) string {
	return f.Base() + " | stats by (trace_id) " + sums() +
		", count() if (-" + notModel + ") llm_calls, count() if (" + q(fOperation) + ":=execute_tool) tools, min(_time) start, max(duration) longest, max(" + q(fService) + ") service, max(" + q(fService) + ") if (" + q(fOperation) + ":=invoke_agent) agent_service, max(" + q(fAgent) + ") agent" +
		" | " + tokenTotal + " | sort by (" + order + " desc) | limit " + strconv.Itoa(limit)
}

var traceIDRe = regexp.MustCompile(`^[0-9a-fA-F]{16,32}$`)

// RunCostQuery prices the given traces per model.
func RunCostQuery(f Filter, ids []string) string {
	qs := []string{}
	for _, id := range ids {
		if traceIDRe.MatchString(id) {
			qs = append(qs, q(id))
		}
	}
	return "trace_id:in(" + strings.Join(qs, ", ") + ") " + f.Base() + " | stats by (trace_id, " + strings.TrimPrefix(by(modelBy...), "(") + " " + sums()
}

// LoopQuery finds tools called at least min times in one trace.
func LoopQuery(f Filter, min, limit int) string {
	return f.Base() + " " + q(fOperation) + ":=execute_tool | stats by (trace_id, " + q(fTool) + ") count() n | filter n:>=" + strconv.Itoa(min) + " | sort by (n desc) | limit " + strconv.Itoa(limit)
}

// BuildRuns merges the run rows (by tokens and by calls), prices them with
// the per-model rows and flags loops and runaway runs.
func BuildRuns(cat Catalog, byTokens, byCalls, costRows, loopRows []Row, loopMin, runawayCalls, limit int) RunsReport {
	runs := map[string]*Run{}
	for _, rows := range [][]Row{byTokens, byCalls} {
		for _, r := range rows {
			id := r["trace_id"]
			if id == "" || runs[id] != nil {
				continue
			}
			start, _ := time.Parse(time.RFC3339Nano, r["start"])
			service := r["agent_service"]
			if service == "" { // no invoke_agent span: a plain request or job
				service = r["service"]
			}
			runs[id] = &Run{
				TraceID: id, Start: start, Service: service, Agent: r["agent"],
				Calls: num(r, "llm_calls"), Tools: num(r, "tools"), Errors: num(r, "errors"),
				Tokens: tokensOf(r), LongestMs: num(r, "longest") / 1e6, Models: []string{}, Flags: []string{},
			}
		}
	}
	for _, r := range costRows {
		run := runs[r["trace_id"]]
		if run == nil {
			continue
		}
		m := modelOf(r)
		if m != "" && !contains(run.Models, m) {
			run.Models = append(run.Models, m)
		}
		if p, ok := cat.Lookup(m); ok {
			run.CostUSD += p.Cost(tokensOf(r))
		}
	}
	rep := RunsReport{Runs: []Run{}, Loops: []Loop{}, LoopToolCalls: loopMin, RunawayLLMCall: runawayCalls}
	for _, r := range loopRows {
		l := Loop{TraceID: r["trace_id"], Tool: r[fTool], Count: num(r, "n")}
		if l.Tool == "" {
			l.Tool = "(unnamed tool)"
		}
		rep.Loops = append(rep.Loops, l)
		if run := runs[l.TraceID]; run != nil {
			run.Flags = append(run.Flags, fmt.Sprintf("loop: %s called %.0f times", l.Tool, l.Count))
		}
	}
	for _, run := range runs {
		if run.Calls >= float64(runawayCalls) {
			run.Flags = append(run.Flags, fmt.Sprintf("runaway: %.0f model calls", run.Calls))
			rep.Runaway++
		}
		sort.Strings(run.Models)
		rep.Runs = append(rep.Runs, *run)
	}
	sort.Slice(rep.Runs, func(i, j int) bool {
		if rep.Runs[i].CostUSD != rep.Runs[j].CostUSD {
			return rep.Runs[i].CostUSD > rep.Runs[j].CostUSD
		}
		return rep.Runs[i].Tokens.Total() > rep.Runs[j].Tokens.Total()
	})
	if len(rep.Runs) > limit {
		rep.Runs = rep.Runs[:limit]
	}
	return rep
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}
