package privacy

import (
	"bytes"
	"encoding/json"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/pmetric"
	"go.opentelemetry.io/collector/pdata/ptrace"
)

// maxDepth bounds recursion over nested maps/slices sent by clients.
const maxDepth = 16

// value masks one attribute value in place (strings, and nested maps/slices).
func (m *Masker) value(v pcommon.Value, depth int) int {
	if depth > maxDepth {
		return 0
	}
	switch v.Type() {
	case pcommon.ValueTypeStr:
		if s, ok := m.String(v.Str()); ok {
			v.SetStr(s)
			return 1
		}
	case pcommon.ValueTypeMap:
		return m.attrs(v.Map(), depth+1)
	case pcommon.ValueTypeSlice:
		n := 0
		sl := v.Slice()
		for i := 0; i < sl.Len(); i++ {
			n += m.value(sl.At(i), depth+1)
		}
		return n
	}
	return 0
}

// attrs drops configured keys and masks the remaining values. Returns the
// number of changes.
func (m *Masker) attrs(a pcommon.Map, depth int) int {
	n := 0
	if len(m.drop) > 0 {
		a.RemoveIf(func(k string, _ pcommon.Value) bool {
			if m.drop[k] {
				n++
				return true
			}
			return false
		})
	}
	if len(m.rules) == 0 {
		return n
	}
	a.Range(func(_ string, v pcommon.Value) bool {
		n += m.value(v, depth)
		return true
	})
	return n
}

func (m *Masker) str(get func() string, set func(string)) int {
	if len(m.rules) == 0 {
		return 0
	}
	if s, ok := m.String(get()); ok {
		set(s)
		return 1
	}
	return 0
}

// Traces masks span names are kept (they are route templates), but attributes,
// events, links and status messages are scanned.
func (m *Masker) Traces(td ptrace.Traces) int {
	n := 0
	rs := td.ResourceSpans()
	for i := 0; i < rs.Len(); i++ {
		r := rs.At(i)
		n += m.attrs(r.Resource().Attributes(), 0)
		ss := r.ScopeSpans()
		for j := 0; j < ss.Len(); j++ {
			spans := ss.At(j).Spans()
			for k := 0; k < spans.Len(); k++ {
				sp := spans.At(k)
				n += m.attrs(sp.Attributes(), 0)
				st := sp.Status()
				n += m.str(st.Message, st.SetMessage)
				evs := sp.Events()
				for e := 0; e < evs.Len(); e++ {
					n += m.attrs(evs.At(e).Attributes(), 0)
				}
				links := sp.Links()
				for l := 0; l < links.Len(); l++ {
					n += m.attrs(links.At(l).Attributes(), 0)
				}
			}
		}
	}
	return n
}

func (m *Masker) Logs(ld plog.Logs) int {
	n := 0
	rl := ld.ResourceLogs()
	for i := 0; i < rl.Len(); i++ {
		r := rl.At(i)
		n += m.attrs(r.Resource().Attributes(), 0)
		sl := r.ScopeLogs()
		for j := 0; j < sl.Len(); j++ {
			recs := sl.At(j).LogRecords()
			for k := 0; k < recs.Len(); k++ {
				lr := recs.At(k)
				n += m.attrs(lr.Attributes(), 0)
				if len(m.rules) > 0 {
					n += m.value(lr.Body(), 0)
				}
			}
		}
	}
	return n
}

// Metrics masks datapoint attributes (labels) and resource attributes.
func (m *Masker) Metrics(md pmetric.Metrics) int {
	n := 0
	rm := md.ResourceMetrics()
	for i := 0; i < rm.Len(); i++ {
		r := rm.At(i)
		n += m.attrs(r.Resource().Attributes(), 0)
		sm := r.ScopeMetrics()
		for j := 0; j < sm.Len(); j++ {
			ms := sm.At(j).Metrics()
			for k := 0; k < ms.Len(); k++ {
				n += m.metric(ms.At(k))
			}
		}
	}
	return n
}

func (m *Masker) metric(mt pmetric.Metric) int {
	n := 0
	switch mt.Type() {
	case pmetric.MetricTypeGauge:
		dps := mt.Gauge().DataPoints()
		for i := 0; i < dps.Len(); i++ {
			n += m.attrs(dps.At(i).Attributes(), 0)
		}
	case pmetric.MetricTypeSum:
		dps := mt.Sum().DataPoints()
		for i := 0; i < dps.Len(); i++ {
			n += m.attrs(dps.At(i).Attributes(), 0)
		}
	case pmetric.MetricTypeHistogram:
		dps := mt.Histogram().DataPoints()
		for i := 0; i < dps.Len(); i++ {
			n += m.attrs(dps.At(i).Attributes(), 0)
		}
	case pmetric.MetricTypeExponentialHistogram:
		dps := mt.ExponentialHistogram().DataPoints()
		for i := 0; i < dps.Len(); i++ {
			n += m.attrs(dps.At(i).Attributes(), 0)
		}
	case pmetric.MetricTypeSummary:
		dps := mt.Summary().DataPoints()
		for i := 0; i < dps.Len(); i++ {
			n += m.attrs(dps.At(i).Attributes(), 0)
		}
	}
	return n
}

// Event masks one decoded JSON event (map from json.Unmarshal). Dropped keys
// apply at any depth; event_type and timestamp are never touched.
func (m *Masker) Event(ev map[string]any) int {
	return m.jsonMap(ev, 0, true)
}

func (m *Masker) jsonMap(obj map[string]any, depth int, top bool) int {
	if depth > maxDepth {
		return 0
	}
	n := 0
	for k, v := range obj {
		if top && (k == "event_type" || k == "timestamp" || k == "environment") {
			continue
		}
		if m.drop[k] {
			delete(obj, k)
			n++
			continue
		}
		nv, c := m.jsonValue(v, depth+1)
		if c > 0 {
			obj[k] = nv
			n += c
		}
	}
	return n
}

func (m *Masker) jsonValue(v any, depth int) (any, int) {
	switch x := v.(type) {
	case string:
		if s, ok := m.String(x); ok {
			return s, 1
		}
	case map[string]any:
		return x, m.jsonMap(x, depth, false)
	case []any:
		n := 0
		for i := range x {
			nv, c := m.jsonValue(x[i], depth+1)
			if c > 0 {
				x[i] = nv
				n += c
			}
		}
		return x, n
	}
	return v, 0
}

// EventLine masks one NDJSON line; lines that are not JSON objects are
// returned unchanged (the backend rejects them as before).
func (m *Masker) EventLine(line []byte) ([]byte, int) {
	// UseNumber keeps big integers exact through the round trip.
	dec := json.NewDecoder(bytes.NewReader(line))
	dec.UseNumber()
	var ev map[string]any
	if err := dec.Decode(&ev); err != nil {
		return line, 0
	}
	n := m.Event(ev)
	if n == 0 {
		return line, 0
	}
	out, err := json.Marshal(ev)
	if err != nil {
		return line, 0
	}
	return out, n
}
