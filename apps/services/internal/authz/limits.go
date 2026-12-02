package authz

import (
	"fmt"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/pmetric"
	"go.opentelemetry.io/collector/pdata/ptrace"
	"google.golang.org/protobuf/encoding/protowire"
)

// Payload limits enforced before anything reaches Kafka (#55).
//
// Why: on 2026-11-05 one OTLP log with attributes nested 5,000 levels deep was
// accepted with 200 and stopped every Flink job of every tenant for 58 min
// (protobuf-java refuses more than 100 levels). Worse, the edge allows 4 MiB
// that decode to 32 MiB: a few million levels overflow the Go stack of the
// recursive pdata unmarshal (fatal, not a panic), so one request could kill
// authz and stop ingestion for everyone.
//
// How: before unmarshalling, a linear pre-scan bounds the nesting (protobuf:
// a walk that only descends the OTLP fields leading to AnyValue; JSON: a
// bracket counter). After unmarshalling, a walk checks the remaining limits.
// The limits follow the OpenTelemetry SDK defaults (128 attributes, events
// and links), so a request from a default SDK never hits them. A request over
// any limit gets 400 with the rule in the body; clients do not retry a 400.
const (
	maxValueDepth    = 32        // AnyValue nesting; a top-level attribute value is depth 1
	maxAttributes    = 128       // per record, span, event, link, data point, scope and kvlist
	maxResourceAttrs = 256       // resources carry k8s labels and annotations
	maxKeyBytes      = 256       // attribute key
	maxValueBytes    = 256 << 10 // string or bytes attribute value
	maxBodyBytes     = 1 << 20   // string or bytes log body
	maxSpanEvents    = 128
	maxSpanLinks     = 128
	maxJSONDepth     = 4*maxValueDepth + 16 // kvlist costs 4 JSON levels per AnyValue level
	// A business event is stored in a JSON column that keeps one sub-column
	// per field path. One event with thousands of fields makes every later
	// read of the column need hundreds of MiB (found by the payload tests of
	// 2026-11-24: 5,000 keys in one event broke the Events page of the
	// account). Fields are counted at every nesting level.
	maxEventFields = 256
)

// limitError names the rule a payload broke; Rule is a fixed, small set
// (it labels the authz decision metric).
type limitError struct{ Rule, Detail string }

func (e limitError) Error() string { return "payload limit " + e.Rule + ": " + e.Detail }

func errDepth() error {
	return limitError{"depth", fmt.Sprintf("attribute or body values nested more than %d levels", maxValueDepth)}
}

// ---------------------------------------------------------------------------
// Pre-scan: linear, recursion bounded by the depth limit.

type pbMsg uint8

const (
	pbLeaf pbMsg = iota
	pbLogsReq
	pbResourceLogs
	pbScopeLogs
	pbLogRecord
	pbTracesReq
	pbResourceSpans
	pbScopeSpans
	pbSpan
	pbEvent
	pbLink
	pbMetricsReq
	pbResourceMetrics
	pbScopeMetrics
	pbMetric
	pbNumberSeries // Gauge, Sum
	pbHistogram
	pbExpHistogram
	pbSummary
	pbNumberDP
	pbHistogramDP
	pbExpHistogramDP
	pbSummaryDP
	pbExemplar
	pbResource
	pbScope
	pbKeyValue
	pbAnyValue
	pbArrayValue
	pbKVList
)

// pbChildren lists, per OTLP message, the length-delimited fields that are
// messages on a path to an AnyValue (opentelemetry-proto v1). Other fields
// (strings, bytes, ids, buckets) are skipped without being parsed.
var pbChildren = [pbKVList + 1][16]pbMsg{
	pbLogsReq:         {1: pbResourceLogs},
	pbResourceLogs:    {1: pbResource, 2: pbScopeLogs},
	pbScopeLogs:       {1: pbScope, 2: pbLogRecord},
	pbLogRecord:       {5: pbAnyValue, 6: pbKeyValue},
	pbTracesReq:       {1: pbResourceSpans},
	pbResourceSpans:   {1: pbResource, 2: pbScopeSpans},
	pbScopeSpans:      {1: pbScope, 2: pbSpan},
	pbSpan:            {9: pbKeyValue, 11: pbEvent, 13: pbLink},
	pbEvent:           {3: pbKeyValue},
	pbLink:            {4: pbKeyValue},
	pbMetricsReq:      {1: pbResourceMetrics},
	pbResourceMetrics: {1: pbResource, 2: pbScopeMetrics},
	pbScopeMetrics:    {1: pbScope, 2: pbMetric},
	pbMetric:          {5: pbNumberSeries, 7: pbNumberSeries, 9: pbHistogram, 10: pbExpHistogram, 11: pbSummary, 12: pbKeyValue},
	pbNumberSeries:    {1: pbNumberDP},
	pbHistogram:       {1: pbHistogramDP},
	pbExpHistogram:    {1: pbExpHistogramDP},
	pbSummary:         {1: pbSummaryDP},
	pbNumberDP:        {5: pbExemplar, 7: pbKeyValue},
	pbHistogramDP:     {8: pbExemplar, 9: pbKeyValue},
	pbExpHistogramDP:  {1: pbKeyValue, 11: pbExemplar},
	pbSummaryDP:       {7: pbKeyValue},
	pbExemplar:        {7: pbKeyValue},
	pbResource:        {1: pbKeyValue},
	pbScope:           {3: pbKeyValue},
	pbKeyValue:        {2: pbAnyValue},
	pbAnyValue:        {5: pbArrayValue, 6: pbKVList},
	pbArrayValue:      {1: pbAnyValue},
	pbKVList:          {1: pbKeyValue},
}

// scanProto bounds the AnyValue nesting of an OTLP protobuf request in one
// pass. Malformed wire data is left for the unmarshaller to report.
func scanProto(b []byte, root pbMsg) error { return scanMsg(b, root, 0) }

func scanMsg(b []byte, m pbMsg, depth int) error {
	if m == pbAnyValue {
		if depth++; depth > maxValueDepth {
			return errDepth()
		}
	}
	children := &pbChildren[m]
	for len(b) > 0 {
		num, typ, n := protowire.ConsumeTag(b)
		if n < 0 {
			return nil
		}
		b = b[n:]
		if typ == protowire.BytesType {
			v, n := protowire.ConsumeBytes(b)
			if n < 0 {
				return nil
			}
			b = b[n:]
			if num < protowire.Number(len(children)) && children[num] != pbLeaf {
				child := children[num]
				if err := scanMsg(v, child, depth); err != nil {
					return err
				}
			}
			continue
		}
		n = protowire.ConsumeFieldValue(num, typ, b)
		if n < 0 {
			return nil
		}
		b = b[n:]
	}
	return nil
}

// scanJSON bounds the nesting of a JSON document (objects and arrays) in one
// pass, ignoring brackets inside strings.
func scanJSON(b []byte) error {
	depth, inString, escaped := 0, false, false
	for _, c := range b {
		if inString {
			switch {
			case escaped:
				escaped = false
			case c == '\\':
				escaped = true
			case c == '"':
				inString = false
			}
			continue
		}
		switch c {
		case '"':
			inString = true
		case '{', '[':
			if depth++; depth > maxJSONDepth {
				return errDepth()
			}
		case '}', ']':
			depth--
		}
	}
	return nil
}

// jsonFields counts the fields of a JSON document at every nesting level:
// one per name/value pair, so one per colon outside a string.
func jsonFields(b []byte) int {
	n, inString, escaped := 0, false, false
	for _, c := range b {
		if inString {
			switch {
			case escaped:
				escaped = false
			case c == '\\':
				escaped = true
			case c == '"':
				inString = false
			}
			continue
		}
		switch c {
		case '"':
			inString = true
		case ':':
			n++
		}
	}
	return n
}

// ---------------------------------------------------------------------------
// Walk of the unmarshalled data: counts and sizes.

func checkAttrs(m pcommon.Map, max int) error {
	if m.Len() > max {
		return limitError{"attributes", fmt.Sprintf("%d attributes, at most %d", m.Len(), max)}
	}
	var err error
	m.Range(func(k string, v pcommon.Value) bool {
		if len(k) > maxKeyBytes {
			err = limitError{"key_size", fmt.Sprintf("attribute key of %d bytes, at most %d", len(k), maxKeyBytes)}
			return false
		}
		err = checkValue(v, 1, maxValueBytes)
		return err == nil
	})
	return err
}

func checkValue(v pcommon.Value, depth, maxBytes int) error {
	if depth > maxValueDepth {
		return errDepth()
	}
	size := 0
	switch v.Type() {
	case pcommon.ValueTypeStr:
		size = len(v.Str())
	case pcommon.ValueTypeBytes:
		size = v.Bytes().Len()
	case pcommon.ValueTypeMap:
		m := v.Map()
		if m.Len() > maxAttributes {
			return limitError{"attributes", fmt.Sprintf("map value with %d entries, at most %d", m.Len(), maxAttributes)}
		}
		var err error
		m.Range(func(k string, v pcommon.Value) bool {
			if len(k) > maxKeyBytes {
				err = limitError{"key_size", fmt.Sprintf("map key of %d bytes, at most %d", len(k), maxKeyBytes)}
				return false
			}
			err = checkValue(v, depth+1, maxValueBytes)
			return err == nil
		})
		return err
	case pcommon.ValueTypeSlice:
		s := v.Slice()
		for i := 0; i < s.Len(); i++ {
			if err := checkValue(s.At(i), depth+1, maxValueBytes); err != nil {
				return err
			}
		}
	}
	if size > maxBytes {
		return limitError{"value_size", fmt.Sprintf("value of %d bytes, at most %d", size, maxBytes)}
	}
	return nil
}

func checkScope(s pcommon.InstrumentationScope) error {
	return checkAttrs(s.Attributes(), maxAttributes)
}

func checkLogs(data plog.Logs) error {
	rs := data.ResourceLogs()
	for i := 0; i < rs.Len(); i++ {
		r := rs.At(i)
		if err := checkAttrs(r.Resource().Attributes(), maxResourceAttrs); err != nil {
			return err
		}
		ss := r.ScopeLogs()
		for j := 0; j < ss.Len(); j++ {
			s := ss.At(j)
			if err := checkScope(s.Scope()); err != nil {
				return err
			}
			lr := s.LogRecords()
			for k := 0; k < lr.Len(); k++ {
				rec := lr.At(k)
				if err := checkAttrs(rec.Attributes(), maxAttributes); err != nil {
					return err
				}
				if err := checkValue(rec.Body(), 1, maxBodyBytes); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

func checkTraces(data ptrace.Traces) error {
	rs := data.ResourceSpans()
	for i := 0; i < rs.Len(); i++ {
		r := rs.At(i)
		if err := checkAttrs(r.Resource().Attributes(), maxResourceAttrs); err != nil {
			return err
		}
		ss := r.ScopeSpans()
		for j := 0; j < ss.Len(); j++ {
			s := ss.At(j)
			if err := checkScope(s.Scope()); err != nil {
				return err
			}
			spans := s.Spans()
			for k := 0; k < spans.Len(); k++ {
				sp := spans.At(k)
				if err := checkAttrs(sp.Attributes(), maxAttributes); err != nil {
					return err
				}
				ev := sp.Events()
				if ev.Len() > maxSpanEvents {
					return limitError{"events", fmt.Sprintf("span with %d events, at most %d", ev.Len(), maxSpanEvents)}
				}
				for e := 0; e < ev.Len(); e++ {
					if err := checkAttrs(ev.At(e).Attributes(), maxAttributes); err != nil {
						return err
					}
				}
				ln := sp.Links()
				if ln.Len() > maxSpanLinks {
					return limitError{"links", fmt.Sprintf("span with %d links, at most %d", ln.Len(), maxSpanLinks)}
				}
				for l := 0; l < ln.Len(); l++ {
					if err := checkAttrs(ln.At(l).Attributes(), maxAttributes); err != nil {
						return err
					}
				}
			}
		}
	}
	return nil
}

func checkExemplars(ex pmetric.ExemplarSlice) error {
	for i := 0; i < ex.Len(); i++ {
		if err := checkAttrs(ex.At(i).FilteredAttributes(), maxAttributes); err != nil {
			return err
		}
	}
	return nil
}

func checkMetrics(data pmetric.Metrics) error {
	rs := data.ResourceMetrics()
	for i := 0; i < rs.Len(); i++ {
		r := rs.At(i)
		if err := checkAttrs(r.Resource().Attributes(), maxResourceAttrs); err != nil {
			return err
		}
		ss := r.ScopeMetrics()
		for j := 0; j < ss.Len(); j++ {
			s := ss.At(j)
			if err := checkScope(s.Scope()); err != nil {
				return err
			}
			ms := s.Metrics()
			for k := 0; k < ms.Len(); k++ {
				m := ms.At(k)
				if err := checkAttrs(m.Metadata(), maxAttributes); err != nil {
					return err
				}
				var err error
				switch m.Type() {
				case pmetric.MetricTypeGauge:
					err = checkNumberDPs(m.Gauge().DataPoints())
				case pmetric.MetricTypeSum:
					err = checkNumberDPs(m.Sum().DataPoints())
				case pmetric.MetricTypeHistogram:
					dps := m.Histogram().DataPoints()
					for d := 0; d < dps.Len() && err == nil; d++ {
						if err = checkAttrs(dps.At(d).Attributes(), maxAttributes); err == nil {
							err = checkExemplars(dps.At(d).Exemplars())
						}
					}
				case pmetric.MetricTypeExponentialHistogram:
					dps := m.ExponentialHistogram().DataPoints()
					for d := 0; d < dps.Len() && err == nil; d++ {
						if err = checkAttrs(dps.At(d).Attributes(), maxAttributes); err == nil {
							err = checkExemplars(dps.At(d).Exemplars())
						}
					}
				case pmetric.MetricTypeSummary:
					dps := m.Summary().DataPoints()
					for d := 0; d < dps.Len() && err == nil; d++ {
						err = checkAttrs(dps.At(d).Attributes(), maxAttributes)
					}
				}
				if err != nil {
					return err
				}
			}
		}
	}
	return nil
}

func checkNumberDPs(dps pmetric.NumberDataPointSlice) error {
	for d := 0; d < dps.Len(); d++ {
		if err := checkAttrs(dps.At(d).Attributes(), maxAttributes); err != nil {
			return err
		}
		if err := checkExemplars(dps.At(d).Exemplars()); err != nil {
			return err
		}
	}
	return nil
}
