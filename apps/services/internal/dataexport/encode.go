package dataexport

import (
	"bytes"
	"encoding/json"
	"fmt"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/pmetric"
	"go.opentelemetry.io/collector/pdata/ptrace"

	"github.com/nochaosio/nochaos/apps/services/internal/privacy"
)

const (
	attrEnv    = "deployment.environment.name"
	attrTenant = "tenant.id"
)

// Line is one JSON line for one environment.
type Line struct {
	Env  string
	JSON []byte
}

// envOf reads the environment of a resource and drops the internal
// tenant.id: the bucket belongs to the organization, the id is ours.
func envOf(attrs pcommon.Map) string {
	attrs.Remove(attrTenant)
	if v, ok := attrs.Get(attrEnv); ok && v.Str() != "" {
		return v.Str()
	}
	return UnknownEnv
}

// Encode turns one Kafka record (OTLP protobuf, or an events JSON object)
// into JSON lines, one per environment, with the organization's data
// controls applied. m may be nil (no policy).
func Encode(s Signal, value []byte, m *privacy.Masker) ([]Line, error) {
	switch s {
	case Spans:
		td, err := (&ptrace.ProtoUnmarshaler{}).UnmarshalTraces(value)
		if err != nil {
			return nil, fmt.Errorf("decode traces: %w", err)
		}
		if m != nil {
			m.Traces(td)
		}
		return splitTraces(td)
	case Logs:
		ld, err := (&plog.ProtoUnmarshaler{}).UnmarshalLogs(value)
		if err != nil {
			return nil, fmt.Errorf("decode logs: %w", err)
		}
		if m != nil {
			m.Logs(ld)
		}
		return splitLogs(ld)
	case Metrics:
		md, err := (&pmetric.ProtoUnmarshaler{}).UnmarshalMetrics(value)
		if err != nil {
			return nil, fmt.Errorf("decode metrics: %w", err)
		}
		if m != nil {
			m.Metrics(md)
		}
		return splitMetrics(md)
	case Events:
		return encodeEvent(value, m)
	}
	return nil, fmt.Errorf("unknown signal %q", s)
}

func splitTraces(td ptrace.Traces) ([]Line, error) {
	by := map[string]ptrace.Traces{}
	var order []string
	rss := td.ResourceSpans()
	for i := 0; i < rss.Len(); i++ {
		env := envOf(rss.At(i).Resource().Attributes())
		out, ok := by[env]
		if !ok {
			out = ptrace.NewTraces()
			by[env] = out
			order = append(order, env)
		}
		rss.At(i).CopyTo(out.ResourceSpans().AppendEmpty())
	}
	lines := make([]Line, 0, len(order))
	for _, env := range order {
		b, err := (&ptrace.JSONMarshaler{}).MarshalTraces(by[env])
		if err != nil {
			return nil, err
		}
		lines = append(lines, Line{Env: env, JSON: b})
	}
	return lines, nil
}

func splitLogs(ld plog.Logs) ([]Line, error) {
	by := map[string]plog.Logs{}
	var order []string
	rls := ld.ResourceLogs()
	for i := 0; i < rls.Len(); i++ {
		env := envOf(rls.At(i).Resource().Attributes())
		out, ok := by[env]
		if !ok {
			out = plog.NewLogs()
			by[env] = out
			order = append(order, env)
		}
		rls.At(i).CopyTo(out.ResourceLogs().AppendEmpty())
	}
	lines := make([]Line, 0, len(order))
	for _, env := range order {
		b, err := (&plog.JSONMarshaler{}).MarshalLogs(by[env])
		if err != nil {
			return nil, err
		}
		lines = append(lines, Line{Env: env, JSON: b})
	}
	return lines, nil
}

func splitMetrics(md pmetric.Metrics) ([]Line, error) {
	by := map[string]pmetric.Metrics{}
	var order []string
	rms := md.ResourceMetrics()
	for i := 0; i < rms.Len(); i++ {
		env := envOf(rms.At(i).Resource().Attributes())
		out, ok := by[env]
		if !ok {
			out = pmetric.NewMetrics()
			by[env] = out
			order = append(order, env)
		}
		rms.At(i).CopyTo(out.ResourceMetrics().AppendEmpty())
	}
	lines := make([]Line, 0, len(order))
	for _, env := range order {
		b, err := (&pmetric.JSONMarshaler{}).MarshalMetrics(by[env])
		if err != nil {
			return nil, err
		}
		lines = append(lines, Line{Env: env, JSON: b})
	}
	return lines, nil
}

// encodeEvent takes the events-gw record ({tenant_id, timestamp,
// event_type, environment, body}) and writes it without the tenant id.
func encodeEvent(value []byte, m *privacy.Masker) ([]Line, error) {
	value = bytes.TrimSpace(value)
	if m != nil {
		value, _ = m.EventLine(value)
	}
	dec := json.NewDecoder(bytes.NewReader(value))
	dec.UseNumber() // big integers stay exact
	var ev map[string]any
	if err := dec.Decode(&ev); err != nil {
		return nil, fmt.Errorf("decode event: %w", err)
	}
	delete(ev, "tenant_id")
	env, _ := ev["environment"].(string)
	if env == "" {
		env = UnknownEnv
	}
	b, err := json.Marshal(ev)
	if err != nil {
		return nil, err
	}
	return []Line{{Env: env, JSON: b}}, nil
}
