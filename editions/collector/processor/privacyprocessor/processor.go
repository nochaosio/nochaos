// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package privacyprocessor // import "github.com/nochaosio/nochaos/editions/collector/processor/privacyprocessor"

import (
	"context"

	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/pmetric"
	"go.opentelemetry.io/collector/pdata/ptrace"
	"go.opentelemetry.io/collector/processor"

	"github.com/nochaosio/nochaos/editions/collector/processor/privacyprocessor/internal/metadata"
	"github.com/nochaosio/nochaos/editions/collector/processor/privacyprocessor/internal/redact"
)

type privacyProcessor struct {
	scrubber  scrubber
	telemetry *metadata.TelemetryBuilder
}

func newPrivacyProcessor(set processor.Settings, cfg *Config) (*privacyProcessor, error) {
	r, err := redact.New(cfg.redactRules(), []byte(cfg.HashKey))
	if err != nil {
		return nil, err
	}
	tb, err := metadata.NewTelemetryBuilder(set.TelemetrySettings)
	if err != nil {
		return nil, err
	}
	return &privacyProcessor{
		scrubber:  newScrubber(r, cfg.DropAttributes),
		telemetry: tb,
	}, nil
}

func (p *privacyProcessor) processTraces(ctx context.Context, td ptrace.Traces) (ptrace.Traces, error) {
	p.record(ctx, p.scrubber.traces(td))
	return td, nil
}

func (p *privacyProcessor) processMetrics(ctx context.Context, md pmetric.Metrics) (pmetric.Metrics, error) {
	p.record(ctx, p.scrubber.metrics(md))
	return md, nil
}

func (p *privacyProcessor) processLogs(ctx context.Context, ld plog.Logs) (plog.Logs, error) {
	p.record(ctx, p.scrubber.logs(ld))
	return ld, nil
}

func (p *privacyProcessor) record(ctx context.Context, changes int) {
	if changes > 0 {
		p.telemetry.ProcessorPrivacyChanges.Add(ctx, int64(changes))
	}
}

func (p *privacyProcessor) shutdown(context.Context) error {
	p.telemetry.Shutdown()
	return nil
}
