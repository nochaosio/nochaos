// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package genaicostprocessor

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.opentelemetry.io/collector/component/componenttest"
	"go.opentelemetry.io/collector/consumer/consumertest"
	"go.opentelemetry.io/collector/pdata/ptrace"
	"go.opentelemetry.io/otel/sdk/metric/metricdata"
	"go.opentelemetry.io/otel/sdk/metric/metricdata/metricdatatest"

	"github.com/nochaosio/nochaos/editions/collector/processor/genaicostprocessor/internal/metadatatest"
)

func TestProcessTraces(t *testing.T) {
	tests := []struct {
		name     string
		attrs    map[string]any
		wantCost float64
		priced   bool
	}{
		{
			name: "chat with cache",
			attrs: map[string]any{
				"gen_ai.operation.name":                "chat",
				"gen_ai.request.model":                 "claude-sonnet-4",
				"gen_ai.response.model":                "claude-sonnet-4-20250514",
				"gen_ai.usage.input_tokens":            int64(10_000),
				"gen_ai.usage.output_tokens":           int64(1_000),
				"gen_ai.usage.cache_read.input_tokens": int64(4_000),
			},
			wantCost: (6_000*3 + 4_000*0.3 + 1_000*15) / 1e6,
			priced:   true,
		},
		{
			name: "legacy token names",
			attrs: map[string]any{
				"gen_ai.request.model":           "gpt-4o-mini",
				"gen_ai.usage.prompt_tokens":     int64(1_000_000),
				"gen_ai.usage.completion_tokens": int64(0),
			},
			wantCost: 0.15,
			priced:   true,
		},
		{
			name: "agent span is not priced",
			attrs: map[string]any{
				"gen_ai.operation.name":      "invoke_agent",
				"gen_ai.request.model":       "gpt-5",
				"gen_ai.usage.input_tokens":  int64(100),
				"gen_ai.usage.output_tokens": int64(100),
			},
		},
		{
			name:  "not a GenAI span",
			attrs: map[string]any{"http.route": "/orders"},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			sink := new(consumertest.TracesSink)
			tel := componenttest.NewTelemetry()
			t.Cleanup(func() { require.NoError(t, tel.Shutdown(context.Background())) })
			p, err := NewFactory().CreateTraces(context.Background(), metadatatest.NewSettings(tel), createDefaultConfig(), sink)
			require.NoError(t, err)

			require.NoError(t, p.ConsumeTraces(context.Background(), tracesWith(tt.attrs)))

			attrs := sink.AllTraces()[0].ResourceSpans().At(0).ScopeSpans().At(0).Spans().At(0).Attributes()
			cost, ok := attrs.Get(defaultCostAttribute)
			assert.Equal(t, tt.priced, ok)
			if tt.priced {
				assert.InDelta(t, tt.wantCost, cost.Double(), 1e-12)
				metadatatest.AssertEqualProcessorGenaicostSpansPriced(t, tel,
					[]metricdata.DataPoint[int64]{{Value: 1}}, metricdatatest.IgnoreTimestamp())
			}
		})
	}
}

func TestUnpricedModelIsCounted(t *testing.T) {
	sink := new(consumertest.TracesSink)
	tel := componenttest.NewTelemetry()
	t.Cleanup(func() { require.NoError(t, tel.Shutdown(context.Background())) })
	p, err := NewFactory().CreateTraces(context.Background(), metadatatest.NewSettings(tel), createDefaultConfig(), sink)
	require.NoError(t, err)

	td := tracesWith(map[string]any{
		"gen_ai.request.model":      "in-house-model",
		"gen_ai.usage.input_tokens": int64(10),
	})
	require.NoError(t, p.ConsumeTraces(context.Background(), td))

	metadatatest.AssertEqualProcessorGenaicostSpansUnpriced(t, tel,
		[]metricdata.DataPoint[int64]{{Value: 1}}, metricdatatest.IgnoreTimestamp())
}

func TestExistingCostIsKept(t *testing.T) {
	sink := new(consumertest.TracesSink)
	p, err := NewFactory().CreateTraces(context.Background(),
		metadatatest.NewSettings(componenttest.NewTelemetry()), createDefaultConfig(), sink)
	require.NoError(t, err)

	td := tracesWith(map[string]any{
		"gen_ai.request.model":      "gpt-5",
		"gen_ai.usage.input_tokens": int64(10),
		defaultCostAttribute:        0.42,
	})
	require.NoError(t, p.ConsumeTraces(context.Background(), td))

	cost, _ := sink.AllTraces()[0].ResourceSpans().At(0).ScopeSpans().At(0).Spans().At(0).Attributes().Get(defaultCostAttribute)
	assert.InDelta(t, 0.42, cost.Double(), 1e-12)
}

func tracesWith(attrs map[string]any) ptrace.Traces {
	td := ptrace.NewTraces()
	span := td.ResourceSpans().AppendEmpty().ScopeSpans().AppendEmpty().Spans().AppendEmpty()
	span.SetName("call")
	_ = span.Attributes().FromRaw(attrs)
	return td
}
