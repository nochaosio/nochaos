// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package privacyprocessor // import "github.com/nochaosio/nochaos/editions/collector/processor/privacyprocessor"

import (
	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/pmetric"
	"go.opentelemetry.io/collector/pdata/ptrace"

	"github.com/nochaosio/nochaos/editions/collector/processor/privacyprocessor/internal/redact"
)

// maxDepth bounds recursion into nested maps and slices sent by clients.
const maxDepth = 16

// scrubber walks telemetry and applies the redactor and the dropped keys.
// Every method returns the number of values it changed or removed.
type scrubber struct {
	redactor *redact.Redactor
	drop     map[string]struct{}
}

func newScrubber(r *redact.Redactor, dropKeys []string) scrubber {
	drop := make(map[string]struct{}, len(dropKeys))
	for _, k := range dropKeys {
		drop[k] = struct{}{}
	}
	return scrubber{redactor: r, drop: drop}
}

func (s scrubber) traces(td ptrace.Traces) int {
	n := 0
	for _, rs := range td.ResourceSpans().All() {
		n += s.attributes(rs.Resource().Attributes(), 0)
		for _, ss := range rs.ScopeSpans().All() {
			for _, span := range ss.Spans().All() {
				n += s.attributes(span.Attributes(), 0)
				n += s.str(span.Status().Message(), span.Status().SetMessage)
				for _, ev := range span.Events().All() {
					n += s.attributes(ev.Attributes(), 0)
				}
				for _, link := range span.Links().All() {
					n += s.attributes(link.Attributes(), 0)
				}
			}
		}
	}
	return n
}

func (s scrubber) logs(ld plog.Logs) int {
	n := 0
	for _, rl := range ld.ResourceLogs().All() {
		n += s.attributes(rl.Resource().Attributes(), 0)
		for _, sl := range rl.ScopeLogs().All() {
			for _, lr := range sl.LogRecords().All() {
				n += s.attributes(lr.Attributes(), 0)
				n += s.value(lr.Body(), 0)
			}
		}
	}
	return n
}

func (s scrubber) metrics(md pmetric.Metrics) int {
	n := 0
	for _, rm := range md.ResourceMetrics().All() {
		n += s.attributes(rm.Resource().Attributes(), 0)
		for _, sm := range rm.ScopeMetrics().All() {
			for _, m := range sm.Metrics().All() {
				n += s.metric(m)
			}
		}
	}
	return n
}

func (s scrubber) metric(m pmetric.Metric) int {
	n := 0
	switch m.Type() {
	case pmetric.MetricTypeGauge:
		for _, dp := range m.Gauge().DataPoints().All() {
			n += s.attributes(dp.Attributes(), 0)
		}
	case pmetric.MetricTypeSum:
		for _, dp := range m.Sum().DataPoints().All() {
			n += s.attributes(dp.Attributes(), 0)
		}
	case pmetric.MetricTypeHistogram:
		for _, dp := range m.Histogram().DataPoints().All() {
			n += s.attributes(dp.Attributes(), 0)
		}
	case pmetric.MetricTypeExponentialHistogram:
		for _, dp := range m.ExponentialHistogram().DataPoints().All() {
			n += s.attributes(dp.Attributes(), 0)
		}
	case pmetric.MetricTypeSummary:
		for _, dp := range m.Summary().DataPoints().All() {
			n += s.attributes(dp.Attributes(), 0)
		}
	}
	return n
}

func (s scrubber) attributes(attrs pcommon.Map, depth int) int {
	n := 0
	if len(s.drop) > 0 {
		attrs.RemoveIf(func(k string, _ pcommon.Value) bool {
			_, drop := s.drop[k]
			if drop {
				n++
			}
			return drop
		})
	}
	if s.redactor.Empty() {
		return n
	}
	for _, v := range attrs.All() {
		n += s.value(v, depth)
	}
	return n
}

func (s scrubber) value(v pcommon.Value, depth int) int {
	if depth > maxDepth {
		return 0
	}
	switch v.Type() {
	case pcommon.ValueTypeStr:
		return s.str(v.Str(), v.SetStr)
	case pcommon.ValueTypeMap:
		return s.attributes(v.Map(), depth+1)
	case pcommon.ValueTypeSlice:
		n := 0
		for _, item := range v.Slice().All() {
			n += s.value(item, depth+1)
		}
		return n
	default:
		return 0
	}
}

func (s scrubber) str(current string, set func(string)) int {
	if s.redactor.Empty() {
		return 0
	}
	if redacted, changed := s.redactor.Redact(current); changed {
		set(redacted)
		return 1
	}
	return 0
}
