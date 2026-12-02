// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package genaicostprocessor // import "github.com/nochaosio/nochaos/editions/collector/processor/genaicostprocessor"

import (
	"context"

	"go.opentelemetry.io/collector/component"
	"go.opentelemetry.io/collector/consumer"
	"go.opentelemetry.io/collector/processor"
	"go.opentelemetry.io/collector/processor/processorhelper"

	"github.com/nochaosio/nochaos/editions/collector/processor/genaicostprocessor/internal/metadata"
)

const defaultCostAttribute = "gen_ai.usage.cost"

// NewFactory returns the factory of the GenAI cost processor.
func NewFactory() processor.Factory {
	return processor.NewFactory(
		metadata.Type,
		createDefaultConfig,
		processor.WithTraces(createTraces, metadata.TracesStability),
	)
}

func createDefaultConfig() component.Config {
	return &Config{
		BuiltinPrices: true,
		CostAttribute: defaultCostAttribute,
	}
}

func createTraces(ctx context.Context, set processor.Settings, cfg component.Config, next consumer.Traces) (processor.Traces, error) {
	p, err := newCostProcessor(set, cfg.(*Config))
	if err != nil {
		return nil, err
	}
	return processorhelper.NewTraces(ctx, set, cfg, next, p.processTraces,
		processorhelper.WithCapabilities(consumer.Capabilities{MutatesData: true}),
		processorhelper.WithShutdown(p.shutdown))
}
