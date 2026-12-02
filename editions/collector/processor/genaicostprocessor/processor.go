// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package genaicostprocessor // import "github.com/nochaosio/nochaos/editions/collector/processor/genaicostprocessor"

import (
	"context"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/ptrace"
	"go.opentelemetry.io/collector/processor"

	"github.com/nochaosio/nochaos/editions/collector/processor/genaicostprocessor/internal/metadata"
	"github.com/nochaosio/nochaos/editions/collector/processor/genaicostprocessor/internal/pricing"
)

type costProcessor struct {
	catalog       pricing.Catalog
	costAttribute string
	telemetry     *metadata.TelemetryBuilder
}

func newCostProcessor(set processor.Settings, cfg *Config) (*costProcessor, error) {
	tb, err := metadata.NewTelemetryBuilder(set.TelemetrySettings)
	if err != nil {
		return nil, err
	}
	return &costProcessor{
		catalog:       cfg.catalog(),
		costAttribute: cfg.CostAttribute,
		telemetry:     tb,
	}, nil
}

func (p *costProcessor) processTraces(ctx context.Context, td ptrace.Traces) (ptrace.Traces, error) {
	var priced, unpriced int64
	for _, rs := range td.ResourceSpans().All() {
		for _, ss := range rs.ScopeSpans().All() {
			for _, span := range ss.Spans().All() {
				switch p.price(span.Attributes()) {
				case outcomePriced:
					priced++
				case outcomeUnpriced:
					unpriced++
				}
			}
		}
	}
	if priced > 0 {
		p.telemetry.ProcessorGenaicostSpansPriced.Add(ctx, priced)
	}
	if unpriced > 0 {
		p.telemetry.ProcessorGenaicostSpansUnpriced.Add(ctx, unpriced)
	}
	return td, nil
}

type outcome int

const (
	outcomeSkipped outcome = iota
	outcomePriced
	outcomeUnpriced
)

func (p *costProcessor) price(attrs pcommon.Map) outcome {
	if _, done := attrs.Get(p.costAttribute); done {
		return outcomeSkipped
	}
	call, ok := readModelCall(attrs)
	if !ok {
		return outcomeSkipped
	}
	price, ok := p.catalog.Lookup(call.model)
	if !ok {
		return outcomeUnpriced
	}
	attrs.PutDouble(p.costAttribute, price.Cost(call.usage))
	return outcomePriced
}

func (p *costProcessor) shutdown(context.Context) error {
	p.telemetry.Shutdown()
	return nil
}
