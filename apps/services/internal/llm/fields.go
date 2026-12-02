// Package llm is AI observability (docs/llm.md): what the LLM and agent calls
// of an account cost, how fast and how reliable they are, and where the money
// goes. It reads the spans the account already sends: any instrumentation
// that follows the OpenTelemetry GenAI semantic conventions (gen_ai.*), such
// as the Claude and OpenAI SDKs, OpenLLMetry or OpenInference, works with no
// extra setup. Nothing is precomputed: every view is a LogsQL stats query
// over the tenant's VictoriaTraces, and cost is priced here from a catalog of
// list prices that the account can override.
package llm

import (
	"regexp"
	"strconv"
	"strings"
)

// VictoriaTraces stores span attributes as "span_attr:<key>" and resource
// attributes as "resource_attr:<key>".
const (
	fService   = "resource_attr:service.name"
	fEnv       = "resource_attr:deployment.environment.name"
	fOperation = "span_attr:gen_ai.operation.name"
	fProvider  = "span_attr:gen_ai.provider.name"
	fSystem    = "span_attr:gen_ai.system" // the older name of the provider
	fReqModel  = "span_attr:gen_ai.request.model"
	fRespModel = "span_attr:gen_ai.response.model"
	fAgent     = "span_attr:gen_ai.agent.name"
	fTool      = "span_attr:gen_ai.tool.name"
)

// Token counts come under more than one name: the current conventions, and
// the names OpenLLMetry and older SDKs still send. Each count is the first
// name that has data in a group (they are never added together).
var (
	inputFields      = []string{"span_attr:gen_ai.usage.input_tokens", "span_attr:gen_ai.usage.prompt_tokens"}
	outputFields     = []string{"span_attr:gen_ai.usage.output_tokens", "span_attr:gen_ai.usage.completion_tokens"}
	cacheReadFields  = []string{"span_attr:gen_ai.usage.cache_read.input_tokens", "span_attr:gen_ai.usage.cache_read_input_tokens"}
	cacheWriteFields = []string{"span_attr:gen_ai.usage.cache_write.input_tokens", "span_attr:gen_ai.usage.cache_creation.input_tokens", "span_attr:gen_ai.usage.cache_creation_input_tokens"}
	// contentFields carry prompts and completions. Instrumentations record
	// them only when content capture is on, which most companies want to know
	// about (the privacy masking rules apply to them like to any attribute).
	contentFields = []string{"span_attr:gen_ai.input.messages", "span_attr:gen_ai.output.messages", "span_attr:gen_ai.system_instructions", "span_attr:gen_ai.prompt", "span_attr:gen_ai.completion"}
)

// q quotes a value or a field name for LogsQL.
func q(s string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", `\n`).Replace(s) + `"`
}

// Filter narrows the spans a query reads. Every value is quoted, never
// pasted into the query.
type Filter struct {
	Env string
	// Envs is a list of environments (the API's ?env=a,b); when set it is
	// used instead of Env.
	Envs    []string
	Service string
	Model   string // request or response model
}

// genAI matches every span of a GenAI call: an operation, a model or a provider.
var genAI = "(" + q(fOperation) + ":* OR " + q(fReqModel) + ":* OR " + q(fProvider) + ":* OR " + q(fSystem) + ":*)"

// Agent steps and tool executions are GenAI spans but not model calls:
// they carry no tokens and their durations are whole runs or tools.
var agentOps = map[string]bool{"invoke_agent": true, "create_agent": true, "execute_tool": true}

var notModel = q(fOperation) + `:in("invoke_agent", "create_agent", "execute_tool")`

// IsModelCall reports whether a gen_ai.operation.name is a call to a model.
func IsModelCall(op string) bool { return !agentOps[op] }

// models narrows the base filter to model calls.
func (f Filter) models() string { return f.Base() + " -" + notModel }

// Base is the filter part of every query.
func (f Filter) Base() string {
	b := genAI
	list := f.Envs
	if len(list) == 0 && f.Env != "" {
		list = []string{f.Env}
	}
	if len(list) == 1 {
		b += " " + q(fEnv) + ":=" + q(list[0])
	} else if len(list) > 1 {
		vals := make([]string, len(list))
		for i, e := range list {
			vals[i] = q(e)
		}
		b += " " + q(fEnv) + ":in(" + strings.Join(vals, ",") + ")"
	}
	if f.Service != "" {
		b += " " + q(fService) + ":=" + q(f.Service)
	}
	if f.Model != "" {
		b += " (" + q(fReqModel) + ":=" + q(f.Model) + " OR " + q(fRespModel) + ":=" + q(f.Model) + ")"
	}
	return b
}

// sums are the stats every aggregate query computes, named t0..tN so the
// row parser does not depend on the attribute names.
func sums() string {
	parts := []string{"count() calls", "count() if (status_code:=2) errors", "sum(duration) dur_ns"}
	for i, f := range tokenFields() {
		parts = append(parts, "sum("+q(f)+") t"+strconv.Itoa(i))
	}
	return strings.Join(parts, ", ")
}

func tokenFields() []string {
	out := append([]string{}, inputFields...)
	out = append(out, outputFields...)
	out = append(out, cacheReadFields...)
	return append(out, cacheWriteFields...)
}

// modelBy are the group fields that identify a priced model.
var modelBy = []string{fProvider, fSystem, fReqModel, fRespModel}

func by(fields ...string) string {
	qs := make([]string, len(fields))
	for i, f := range fields {
		qs[i] = q(f)
	}
	return "(" + strings.Join(qs, ", ") + ")"
}

// attributionRe accepts the attribute an account charges costs back to:
// a span or resource attribute key.
var attributionRe = regexp.MustCompile(`^(span_attr|resource_attr):[A-Za-z0-9_][A-Za-z0-9_.\-/]{0,99}$`)

// ValidAttribution reports whether key can group costs ("" means none).
func ValidAttribution(key string) bool { return key == "" || attributionRe.MatchString(key) }

// BreakdownQuery groups calls by service, operation, model and (when set)
// the attribution attribute, with the content capture count.
func BreakdownQuery(f Filter, attribution string) string {
	fields := append([]string{fService, fOperation}, modelBy...)
	if attribution != "" {
		fields = append(fields, attribution)
	}
	content := make([]string, len(contentFields))
	for i, c := range contentFields {
		content[i] = q(c) + ":*"
	}
	return f.Base() + " | stats by " + by(fields...) + " " + sums() + ", count() if (" + strings.Join(content, " OR ") + ") content"
}

// LatencyQuery computes latency percentiles per model.
func LatencyQuery(f Filter) string {
	return f.models() + " | stats by " + by(modelBy...) + " count() calls, quantile(0.5, duration) p50, quantile(0.95, duration) p95, quantile(0.99, duration) p99"
}

// SeriesQuery buckets calls, errors and tokens per model over time.
func SeriesQuery(f Filter, step string) string {
	return f.models() + " | stats by (_time:" + step + ", " + strings.TrimPrefix(by(modelBy...), "(") + " " + sums()
}

// CostQuery is the smallest query that prices a window: tokens per model.
func CostQuery(f Filter) string {
	return f.models() + " | stats by " + by(modelBy...) + " " + sums()
}
