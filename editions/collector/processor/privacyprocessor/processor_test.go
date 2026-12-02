// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package privacyprocessor

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.opentelemetry.io/collector/component/componenttest"
	"go.opentelemetry.io/collector/consumer/consumertest"
	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/pmetric"
	"go.opentelemetry.io/collector/pdata/ptrace"
	"go.opentelemetry.io/collector/processor/processortest"
	"go.opentelemetry.io/otel/sdk/metric/metricdata"
	"go.opentelemetry.io/otel/sdk/metric/metricdata/metricdatatest"

	"github.com/nochaosio/nochaos/editions/collector/processor/privacyprocessor/internal/metadata"
	"github.com/nochaosio/nochaos/editions/collector/processor/privacyprocessor/internal/metadatatest"
	"github.com/nochaosio/nochaos/editions/collector/processor/privacyprocessor/internal/redact"
)

func testConfig() *Config {
	return &Config{
		Rules: []RuleConfig{
			{Name: "email", Detector: redact.Email, Action: redact.Mask},
			{Name: "ipv4", Detector: redact.IPv4, Action: redact.Hash},
		},
		DropAttributes: []string{"http.request.header.cookie"},
		HashKey:        "key",
	}
}

func TestProcessTraces(t *testing.T) {
	tel := componenttest.NewTelemetry()
	t.Cleanup(func() { require.NoError(t, tel.Shutdown(context.Background())) })
	set := metadatatest.NewSettings(tel)
	sink := new(consumertest.TracesSink)
	p, err := NewFactory().CreateTraces(context.Background(), set, testConfig(), sink)
	require.NoError(t, err)

	td := ptrace.NewTraces()
	rs := td.ResourceSpans().AppendEmpty()
	rs.Resource().Attributes().PutStr("service.name", "checkout")
	span := rs.ScopeSpans().AppendEmpty().Spans().AppendEmpty()
	span.Attributes().PutStr("user.email", "alice@example.com")
	span.Attributes().PutStr("http.request.header.cookie", "session=abc")
	span.Attributes().PutStr("client.address", "10.1.2.3")
	span.Status().SetMessage("no account for bob@example.com")
	nested := span.Events().AppendEmpty().Attributes().PutEmptyMap("payload")
	nested.PutStr("contact", "carol@example.com")

	require.NoError(t, p.ConsumeTraces(context.Background(), td))

	got := sink.AllTraces()[0].ResourceSpans().At(0).ScopeSpans().At(0).Spans().At(0)
	email, _ := got.Attributes().Get("user.email")
	assert.Equal(t, "[REDACTED:email]", email.Str())
	_, hasCookie := got.Attributes().Get("http.request.header.cookie")
	assert.False(t, hasCookie)
	addr, _ := got.Attributes().Get("client.address")
	assert.Regexp(t, `^hash:[0-9a-f]{16}$`, addr.Str())
	assert.Equal(t, "no account for [REDACTED:email]", got.Status().Message())
	contact, _ := got.Events().At(0).Attributes().Get("payload")
	inner, _ := contact.Map().Get("contact")
	assert.Equal(t, "[REDACTED:email]", inner.Str())
	service, _ := sink.AllTraces()[0].ResourceSpans().At(0).Resource().Attributes().Get("service.name")
	assert.Equal(t, "checkout", service.Str())

	metadatatest.AssertEqualProcessorPrivacyChanges(t, tel, []metricdata.DataPoint[int64]{{Value: 5}},
		metricdatatest.IgnoreTimestamp())
}

func TestProcessLogsBody(t *testing.T) {
	sink := new(consumertest.LogsSink)
	p, err := NewFactory().CreateLogs(context.Background(), processortest.NewNopSettings(metadata.Type), testConfig(), sink)
	require.NoError(t, err)

	ld := plog.NewLogs()
	lr := ld.ResourceLogs().AppendEmpty().ScopeLogs().AppendEmpty().LogRecords().AppendEmpty()
	lr.Body().SetStr("password reset sent to alice@example.com")

	require.NoError(t, p.ConsumeLogs(context.Background(), ld))
	body := sink.AllLogs()[0].ResourceLogs().At(0).ScopeLogs().At(0).LogRecords().At(0).Body()
	assert.Equal(t, "password reset sent to [REDACTED:email]", body.Str())
}

func TestProcessMetricsDataPointAttributes(t *testing.T) {
	sink := new(consumertest.MetricsSink)
	p, err := NewFactory().CreateMetrics(context.Background(), processortest.NewNopSettings(metadata.Type), testConfig(), sink)
	require.NoError(t, err)

	md := pmetric.NewMetrics()
	m := md.ResourceMetrics().AppendEmpty().ScopeMetrics().AppendEmpty().Metrics().AppendEmpty()
	dp := m.SetEmptySum().DataPoints().AppendEmpty()
	dp.Attributes().PutStr("customer", "alice@example.com")

	require.NoError(t, p.ConsumeMetrics(context.Background(), md))
	got := sink.AllMetrics()[0].ResourceMetrics().At(0).ScopeMetrics().At(0).Metrics().At(0).Sum().DataPoints().At(0)
	customer, _ := got.Attributes().Get("customer")
	assert.Equal(t, "[REDACTED:email]", customer.Str())
}

func TestDropOnlyConfigLeavesValues(t *testing.T) {
	sink := new(consumertest.LogsSink)
	cfg := &Config{DropAttributes: []string{"secret"}}
	p, err := NewFactory().CreateLogs(context.Background(), processortest.NewNopSettings(metadata.Type), cfg, sink)
	require.NoError(t, err)

	ld := plog.NewLogs()
	attrs := ld.ResourceLogs().AppendEmpty().ScopeLogs().AppendEmpty().LogRecords().AppendEmpty().Attributes()
	attrs.PutStr("secret", "x")
	attrs.PutStr("email", "alice@example.com")

	require.NoError(t, p.ConsumeLogs(context.Background(), ld))
	got := sink.AllLogs()[0].ResourceLogs().At(0).ScopeLogs().At(0).LogRecords().At(0).Attributes()
	assert.Equal(t, map[string]any{"email": "alice@example.com"}, got.AsRaw())
}
