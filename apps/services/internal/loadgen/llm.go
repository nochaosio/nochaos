package loadgen

import (
	"fmt"
	mrand "math/rand/v2"
	"time"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/ptrace"
)

// AI traffic for AI observability (docs/llm.md): the spans GenAI
// instrumentation (Claude and OpenAI SDKs, OpenLLMetry) sends, following the
// OpenTelemetry GenAI semantic conventions. Four workloads of a company:
//
//   - support-agent: an agent (invoke_agent) that thinks with Sonnet and calls
//     tools; now and then it loops on a tool and runs away. It records prompt
//     content on a share of its calls, so content capture shows up.
//   - doc-summarizer: Opus on short outputs and long, uncached prompts: what
//     the advisor exists for.
//   - search-api: embeddings on OpenAI.
//   - recommendations: a small OpenAI model, with rate limits during incidents.
type aiCall struct {
	provider, model, op  string
	in, out, read, write int64
	ms                   float64
	err                  string
	tool                 string
}

func tokens(median float64) int64 { return int64(lognormal(median)) + 1 }

// buildLLMTraces returns count traces of AI workloads.
func buildLLMTraces(count int, env string, now time.Time) ptrace.Traces {
	td := ptrace.NewTraces()
	spans := map[string]ptrace.SpanSlice{}
	slice := func(svc string) ptrace.SpanSlice {
		if s, ok := spans[svc]; ok {
			return s
		}
		rs := td.ResourceSpans().AppendEmpty()
		rs.Resource().Attributes().PutStr("service.name", svc)
		rs.Resource().Attributes().PutStr("service.version", "2.4.0")
		rs.Resource().Attributes().PutStr("deployment.environment.name", env)
		ss := rs.ScopeSpans().AppendEmpty()
		ss.Scope().SetName("loadgen.genai")
		spans[svc] = ss.Spans()
		return ss.Spans()
	}
	newSpan := func(svc string, tid pcommon.TraceID, parent pcommon.SpanID, name string, kind ptrace.SpanKind, start time.Time, d time.Duration) (ptrace.Span, pcommon.SpanID) {
		var sid pcommon.SpanID
		copy(sid[:], randID(8))
		sp := slice(svc).AppendEmpty()
		sp.SetTraceID(tid)
		sp.SetSpanID(sid)
		sp.SetParentSpanID(parent)
		sp.SetName(name)
		sp.SetKind(kind)
		sp.SetStartTimestamp(pcommon.NewTimestampFromTime(start))
		sp.SetEndTimestamp(pcommon.NewTimestampFromTime(start.Add(d)))
		return sp, sid
	}
	// call writes one model call (chat, embeddings) or tool call span.
	call := func(svc, team, conv string, tid pcommon.TraceID, parent pcommon.SpanID, at time.Time, c aiCall, content bool) time.Duration {
		d := time.Duration(c.ms * float64(time.Millisecond))
		name := c.op + " " + c.model
		kind := ptrace.SpanKindClient
		if c.op == "execute_tool" {
			name, kind = "execute_tool "+c.tool, ptrace.SpanKindInternal
		}
		sp, _ := newSpan(svc, tid, parent, name, kind, at, d)
		a := sp.Attributes()
		a.PutStr("gen_ai.operation.name", c.op)
		a.PutStr("app.team", team)
		if conv != "" {
			a.PutStr("gen_ai.conversation.id", conv)
		}
		if c.op == "execute_tool" {
			a.PutStr("gen_ai.tool.name", c.tool)
			a.PutStr("gen_ai.tool.type", "function")
		} else {
			a.PutStr("gen_ai.provider.name", c.provider)
			a.PutStr("gen_ai.request.model", c.model)
			a.PutStr("gen_ai.response.model", c.model)
			a.PutInt("gen_ai.usage.input_tokens", c.in)
			if c.out > 0 {
				a.PutInt("gen_ai.usage.output_tokens", c.out)
			}
			if c.read > 0 {
				a.PutInt("gen_ai.usage.cache_read.input_tokens", c.read)
			}
			if c.write > 0 {
				a.PutInt("gen_ai.usage.cache_write.input_tokens", c.write)
			}
			a.PutStr("server.address", map[string]string{"anthropic": "api.anthropic.com", "openai": "api.openai.com"}[c.provider])
		}
		if content {
			a.PutStr("gen_ai.input.messages", `[{"role":"user","parts":[{"type":"text","content":"Where is my order? It was supposed to arrive yesterday."}]}]`)
			a.PutStr("gen_ai.output.messages", `[{"role":"assistant","parts":[{"type":"text","content":"I checked your order: it left the warehouse this morning."}],"finish_reason":"stop"}]`)
		}
		if c.err != "" {
			sp.Status().SetCode(ptrace.StatusCodeError)
			sp.Status().SetMessage(c.err)
			a.PutStr("error.type", c.err)
		} else if c.op != "execute_tool" {
			a.PutStr("gen_ai.response.finish_reasons", `["stop"]`)
		}
		return d
	}
	rateLimited := func(rate float64) string {
		if mrand.Float64() < rate {
			return "rate_limit_error"
		}
		return ""
	}
	for i := 0; i < count; i++ {
		var tid pcommon.TraceID
		copy(tid[:], randID(16))
		start := now.Add(-2 * time.Second)
		errRate := 0.01
		if incident() {
			errRate = 0.12
		}
		switch r := mrand.Float64(); {
		case r < 0.45: // support agent run
			// Runs take up to a minute: they start in the past so the whole
			// run is searchable at once instead of spans from the future.
			start := now.Add(-90 * time.Second)
			conv := fmt.Sprintf("conv_%x", randID(6))
			root, rid := newSpan("support-agent", tid, pcommon.SpanID{}, "invoke_agent support-triage", ptrace.SpanKindServer, start, 0)
			root.Attributes().PutStr("gen_ai.operation.name", "invoke_agent")
			root.Attributes().PutStr("gen_ai.agent.name", "support-triage")
			root.Attributes().PutStr("gen_ai.provider.name", "anthropic")
			root.Attributes().PutStr("gen_ai.request.model", "claude-sonnet-5-5")
			root.Attributes().PutStr("app.team", "support")
			root.Attributes().PutStr("gen_ai.conversation.id", conv)
			steps := 2 + mrand.IntN(4)
			loop := mrand.Float64() < 0.015 // the agent keeps searching and never converges
			if loop {
				steps = 26 + mrand.IntN(10)
			}
			tools := []string{"search_kb", "get_order", "create_ticket", "refund_order"}
			at := start.Add(5 * time.Millisecond)
			prompt := 6000.0
			for s := 0; s < steps; s++ {
				read := int64(0)
				if s > 0 {
					read = int64(prompt * 0.7) // the system prompt and tools come from the cache
				}
				c := aiCall{provider: "anthropic", model: "claude-sonnet-5-5", op: "chat", in: tokens(prompt), out: tokens(220), read: read, ms: lognormal(1400), err: rateLimited(errRate)}
				if s == 0 {
					c.write = int64(prompt * 0.7)
				}
				if c.read > c.in {
					c.read = c.in
				}
				at = at.Add(call("support-agent", "support", conv, tid, rid, at, c, mrand.Float64() < 0.2))
				if s == steps-1 || c.err != "" {
					break
				}
				tool := tools[mrand.IntN(len(tools))]
				if loop {
					tool = "search_kb"
				}
				at = at.Add(call("support-agent", "support", conv, tid, rid, at, aiCall{op: "execute_tool", tool: tool, ms: lognormal(120)}, false))
				prompt += 900
			}
			root.SetEndTimestamp(pcommon.NewTimestampFromTime(at.Add(3 * time.Millisecond)))
		case r < 0.65: // document summaries: Opus, long prompts, short answers, no cache
			sp, sid := newSpan("doc-summarizer", tid, pcommon.SpanID{}, "POST /summaries", ptrace.SpanKindServer, start, 0)
			sp.Attributes().PutStr("http.request.method", "POST")
			sp.Attributes().PutStr("http.route", "/summaries")
			d := call("doc-summarizer", "content", "", tid, sid, start.Add(2*time.Millisecond), aiCall{provider: "anthropic", model: "claude-opus-5-5", op: "chat", in: tokens(4200), out: tokens(180), ms: lognormal(2600), err: rateLimited(errRate / 2)}, false)
			sp.SetEndTimestamp(pcommon.NewTimestampFromTime(start.Add(d + 4*time.Millisecond)))
			sp.Attributes().PutInt("http.response.status_code", 200)
		case r < 0.9: // semantic search: embeddings
			sp, sid := newSpan("search-api", tid, pcommon.SpanID{}, "GET /search", ptrace.SpanKindServer, start, 0)
			sp.Attributes().PutStr("http.request.method", "GET")
			sp.Attributes().PutStr("http.route", "/search")
			d := call("search-api", "search", "", tid, sid, start.Add(time.Millisecond), aiCall{provider: "openai", model: "text-embedding-3-small", op: "embeddings", in: tokens(40), ms: lognormal(90)}, false)
			sp.SetEndTimestamp(pcommon.NewTimestampFromTime(start.Add(d + 15*time.Millisecond)))
			sp.Attributes().PutInt("http.response.status_code", 200)
		default: // product recommendations: a small model, rate limited in incidents
			sp, sid := newSpan("recommendations", tid, pcommon.SpanID{}, "GET /recommendations", ptrace.SpanKindServer, start, 0)
			sp.Attributes().PutStr("http.request.method", "GET")
			sp.Attributes().PutStr("http.route", "/recommendations")
			c := aiCall{provider: "openai", model: "gpt-4o-mini", op: "chat", in: tokens(1500), out: tokens(350), read: 1024, ms: lognormal(900), err: rateLimited(errRate * 2)}
			if c.read > c.in {
				c.read = c.in
			}
			d := call("recommendations", "growth", "", tid, sid, start.Add(time.Millisecond), c, false)
			sp.SetEndTimestamp(pcommon.NewTimestampFromTime(start.Add(d + 5*time.Millisecond)))
			code := int64(200)
			if c.err != "" {
				code = 503
				sp.Status().SetCode(ptrace.StatusCodeError)
			}
			sp.Attributes().PutInt("http.response.status_code", code)
		}
	}
	return td
}
