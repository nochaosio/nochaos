package authz

import (
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"

	"bytes"
	"compress/gzip"
	"encoding/binary"
	"errors"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/pmetric"
	"go.opentelemetry.io/collector/pdata/ptrace"
)

// nest puts a string `levels` AnyValue levels deep under key "a" of m,
// alternating kvlist and array (a top-level value is level 1).
func nest(m pcommon.Map, levels int) {
	v := m.PutEmpty("a")
	for i := 1; i < levels; i++ {
		if i%2 == 1 {
			v = v.SetEmptyMap().PutEmpty("a")
		} else {
			v = v.SetEmptySlice().AppendEmpty()
		}
	}
	v.SetStr("leaf")
}

func logsWith(f func(rec plog.LogRecord)) plog.Logs {
	data := plog.NewLogs()
	rec := data.ResourceLogs().AppendEmpty().ScopeLogs().AppendEmpty().LogRecords().AppendEmpty()
	rec.Body().SetStr("hello")
	f(rec)
	return data
}

func ruleOf(err error) string {
	if lim, ok := errors.AsType[limitError](err); ok {
		return lim.Rule
	}
	if err != nil {
		return "error: " + err.Error()
	}
	return ""
}

func meterLogs(t *testing.T, data plog.Logs) (proto, json string) {
	t.Helper()
	pb, err := (&plog.ProtoMarshaler{}).MarshalLogs(data)
	if err != nil {
		t.Fatal(err)
	}
	js, err := (&plog.JSONMarshaler{}).MarshalLogs(data)
	if err != nil {
		t.Fatal(err)
	}
	_, e1 := meteredBytes(pb, "application/x-protobuf", "", signals.Logs)
	_, e2 := meteredBytes(js, "application/json", "", signals.Logs)
	return ruleOf(e1), ruleOf(e2)
}

func TestLimitsLogs(t *testing.T) {
	for _, tc := range []struct {
		name string
		f    func(rec plog.LogRecord)
		want string
	}{
		{"plain", func(plog.LogRecord) {}, ""},
		{"depth 32 attribute", func(r plog.LogRecord) { nest(r.Attributes(), maxValueDepth) }, ""},
		{"depth 33 attribute", func(r plog.LogRecord) { nest(r.Attributes(), maxValueDepth+1) }, "depth"},
		{"depth 64 kvlist (incident)", func(r plog.LogRecord) { nest(r.Attributes(), 64) }, "depth"},
		{"depth 5000 body", func(r plog.LogRecord) {
			v := r.Body()
			for i := 0; i < 5000; i++ {
				v = v.SetEmptySlice().AppendEmpty()
			}
		}, "depth"},
		{"128 attributes", func(r plog.LogRecord) {
			for i := 0; i < maxAttributes; i++ {
				r.Attributes().PutInt(fmt.Sprint("k", i), 1)
			}
		}, ""},
		{"129 attributes", func(r plog.LogRecord) {
			for i := 0; i <= maxAttributes; i++ {
				r.Attributes().PutInt(fmt.Sprint("k", i), 1)
			}
		}, "attributes"},
		{"129 kvlist entries", func(r plog.LogRecord) {
			m := r.Attributes().PutEmptyMap("m")
			for i := 0; i <= maxAttributes; i++ {
				m.PutInt(fmt.Sprint("k", i), 1)
			}
		}, "attributes"},
		{"long key", func(r plog.LogRecord) { r.Attributes().PutStr(strings.Repeat("k", maxKeyBytes+1), "v") }, "key_size"},
		{"long value", func(r plog.LogRecord) { r.Attributes().PutStr("k", strings.Repeat("v", maxValueBytes+1)) }, "value_size"},
		{"stack trace sized value", func(r plog.LogRecord) { r.Attributes().PutStr("exception.stacktrace", strings.Repeat("v", 200<<10)) }, ""},
		{"1 MiB body", func(r plog.LogRecord) { r.Body().SetStr(strings.Repeat("b", maxBodyBytes)) }, ""},
		{"body over 1 MiB", func(r plog.LogRecord) { r.Body().SetStr(strings.Repeat("b", maxBodyBytes+1)) }, "value_size"},
		{"brackets inside strings", func(r plog.LogRecord) { r.Body().SetStr(strings.Repeat("{[", 10000)) }, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p, j := meterLogs(t, logsWith(tc.f))
			if p != tc.want || j != tc.want {
				t.Fatalf("proto %q json %q, want %q", p, j, tc.want)
			}
		})
	}
}

func TestLimitsResourceAndScope(t *testing.T) {
	data := logsWith(func(plog.LogRecord) {})
	res := data.ResourceLogs().At(0).Resource().Attributes()
	for i := 0; i < maxResourceAttrs; i++ {
		res.PutStr(fmt.Sprint("k8s.pod.label.", i), "x")
	}
	if p, j := meterLogs(t, data); p != "" || j != "" {
		t.Fatalf("resource with %d attributes refused: %q %q", maxResourceAttrs, p, j)
	}
	res.PutStr("one.more", "x")
	if p, _ := meterLogs(t, data); p != "attributes" {
		t.Fatalf("resource over the limit: %q", p)
	}
	data = logsWith(func(plog.LogRecord) {})
	nest(data.ResourceLogs().At(0).ScopeLogs().At(0).Scope().Attributes(), 40)
	if p, j := meterLogs(t, data); p != "depth" || j != "depth" {
		t.Fatalf("deep scope attribute: %q %q", p, j)
	}
}

func TestLimitsTraces(t *testing.T) {
	build := func(f func(sp ptrace.Span)) []byte {
		data := ptrace.NewTraces()
		sp := data.ResourceSpans().AppendEmpty().ScopeSpans().AppendEmpty().Spans().AppendEmpty()
		sp.SetName("GET /")
		f(sp)
		b, _ := (&ptrace.ProtoMarshaler{}).MarshalTraces(data)
		return b
	}
	for _, tc := range []struct {
		name string
		f    func(sp ptrace.Span)
		want string
	}{
		{"plain", func(ptrace.Span) {}, ""},
		{"128 events", func(sp ptrace.Span) {
			for i := 0; i < maxSpanEvents; i++ {
				sp.Events().AppendEmpty().SetName("e")
			}
		}, ""},
		{"129 events", func(sp ptrace.Span) {
			for i := 0; i <= maxSpanEvents; i++ {
				sp.Events().AppendEmpty().SetName("e")
			}
		}, "events"},
		{"129 links", func(sp ptrace.Span) {
			for i := 0; i <= maxSpanLinks; i++ {
				sp.Links().AppendEmpty()
			}
		}, "links"},
		{"deep event attribute", func(sp ptrace.Span) { nest(sp.Events().AppendEmpty().Attributes(), 50) }, "depth"},
		{"deep link attribute", func(sp ptrace.Span) { nest(sp.Links().AppendEmpty().Attributes(), 50) }, "depth"},
		{"deep span attribute", func(sp ptrace.Span) { nest(sp.Attributes(), 33) }, "depth"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := meteredBytes(build(tc.f), "application/x-protobuf", "", signals.Traces)
			if got := ruleOf(err); got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestLimitsMetrics(t *testing.T) {
	build := func(f func(m pmetric.Metric)) []byte {
		data := pmetric.NewMetrics()
		m := data.ResourceMetrics().AppendEmpty().ScopeMetrics().AppendEmpty().Metrics().AppendEmpty()
		m.SetName("x")
		f(m)
		b, _ := (&pmetric.ProtoMarshaler{}).MarshalMetrics(data)
		return b
	}
	for _, tc := range []struct {
		name string
		f    func(m pmetric.Metric)
		want string
	}{
		{"gauge", func(m pmetric.Metric) { m.SetEmptyGauge().DataPoints().AppendEmpty().SetDoubleValue(1) }, ""},
		{"deep sum attribute", func(m pmetric.Metric) {
			dp := m.SetEmptySum().DataPoints().AppendEmpty()
			nest(dp.Attributes(), 40)
		}, "depth"},
		{"deep histogram exemplar", func(m pmetric.Metric) {
			dp := m.SetEmptyHistogram().DataPoints().AppendEmpty()
			nest(dp.Exemplars().AppendEmpty().FilteredAttributes(), 40)
		}, "depth"},
		{"deep exponential histogram", func(m pmetric.Metric) {
			nest(m.SetEmptyExponentialHistogram().DataPoints().AppendEmpty().Attributes(), 40)
		}, "depth"},
		{"deep summary", func(m pmetric.Metric) { nest(m.SetEmptySummary().DataPoints().AppendEmpty().Attributes(), 40) }, "depth"},
		{"deep metadata", func(m pmetric.Metric) { m.SetEmptyGauge(); nest(m.Metadata(), 40) }, "depth"},
		{"129 point attributes", func(m pmetric.Metric) {
			a := m.SetEmptyGauge().DataPoints().AppendEmpty().Attributes()
			for i := 0; i <= maxAttributes; i++ {
				a.PutInt(fmt.Sprint("k", i), 1)
			}
		}, "attributes"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := meteredBytes(build(tc.f), "application/x-protobuf", "", signals.Metrics)
			if got := ruleOf(err); got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}

// deepLogProto encodes a log whose body nests `levels` AnyValues through
// array_value, writing headers outside-in so millions of levels cost O(n).
func deepLogProto(levels int) []byte {
	inner := []byte{0x0a, 0x01, 'x'} // AnyValue{string_value: "x"}
	vl := func(n int) int { var b [10]byte; return binary.PutUvarint(b[:], uint64(n)) }
	sizes := make([]int, levels+1)
	sizes[0] = len(inner)
	for i := 1; i <= levels; i++ {
		arr := 1 + vl(sizes[i-1]) + sizes[i-1]
		sizes[i] = 1 + vl(arr) + arr
	}
	put := func(out []byte, tag byte, n int) []byte { return binary.AppendUvarint(append(out, tag), uint64(n)) }
	body := sizes[levels]
	rec := 1 + vl(body) + body
	scope := 1 + vl(rec) + rec
	res := 1 + vl(scope) + scope
	out := make([]byte, 0, 1+vl(res)+res)
	out = put(out, 0x0a, res)   // resource_logs
	out = put(out, 0x12, scope) // scope_logs
	out = put(out, 0x12, rec)   // log_records
	out = put(out, 0x2a, body)  // body
	for i := levels; i >= 1; i-- {
		out = put(out, 0x2a, 1+vl(sizes[i-1])+sizes[i-1]) // array_value
		out = put(out, 0x0a, sizes[i-1])                  // values
	}
	return append(out, inner...)
}

// Millions of levels used to overflow the Go stack in the recursive unmarshal
// (fatal error, the whole authz process gone). They must be refused cheaply.
func TestLimitsHugeNestingDoesNotCrash(t *testing.T) {
	b := deepLogProto(3_300_000) // just under the 32 MiB decoded bound
	if len(b) > 32<<20 {
		t.Fatalf("payload %d bytes over the decoded bound", len(b))
	}
	var gz bytes.Buffer
	w := gzip.NewWriter(&gz)
	_, _ = w.Write(b)
	_ = w.Close()
	t.Logf("%d levels: %d bytes, %d gzipped", 3_300_000, len(b), gz.Len())
	r := httptest.NewRequest("POST", "/v1/logs", &gz)
	r.Header.Set("Content-Type", "application/x-protobuf")
	r.Header.Set("Content-Encoding", "gzip")
	if _, err := meteredAmount(r, signals.Logs); ruleOf(err) != "depth" {
		t.Fatalf("got %v", err)
	}
	js := strings.Repeat(`{"arrayValue":{"values":[`, 1_000_000)
	if _, err := meteredBytes([]byte(`{"resourceLogs":[`+js), "application/json", "", signals.Logs); ruleOf(err) != "depth" {
		t.Fatalf("json: got %v", err)
	}
}

func TestLimitMessage(t *testing.T) {
	msg := message(400, "limit_depth", signals.Logs)
	if !strings.Contains(msg, "ingestion limits (depth)") || strings.Contains(msg, "·") {
		t.Fatal(msg)
	}
}

func BenchmarkLimitsScanTypicalLogs(b *testing.B) {
	data := plog.NewLogs()
	sl := data.ResourceLogs().AppendEmpty().ScopeLogs().AppendEmpty()
	for i := 0; i < 500; i++ {
		rec := sl.LogRecords().AppendEmpty()
		rec.Body().SetStr("GET /api/orders 200 12ms user=42")
		for k := 0; k < 12; k++ {
			rec.Attributes().PutStr(fmt.Sprint("attr.", k), "value")
		}
	}
	pb, _ := (&plog.ProtoMarshaler{}).MarshalLogs(data)
	b.SetBytes(int64(len(pb)))
	for b.Loop() {
		if _, err := meteredBytes(pb, "application/x-protobuf", "", signals.Logs); err != nil {
			b.Fatal(err)
		}
	}
}
