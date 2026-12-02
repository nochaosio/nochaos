package io.nochaos.oop.stream.schema;

import static org.junit.jupiter.api.Assertions.*;

import com.google.protobuf.ByteString;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.InstrumentationScope;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import io.opentelemetry.proto.metrics.v1.Gauge;
import io.opentelemetry.proto.metrics.v1.Metric;
import io.opentelemetry.proto.metrics.v1.NumberDataPoint;
import io.opentelemetry.proto.metrics.v1.ResourceMetrics;
import io.opentelemetry.proto.metrics.v1.ScopeMetrics;
import io.opentelemetry.proto.metrics.v1.Sum;
import io.opentelemetry.proto.resource.v1.Resource;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import io.opentelemetry.proto.trace.v1.ScopeSpans;
import io.opentelemetry.proto.trace.v1.Span;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class ObservationsTest {
    static final long NOW = 1_800_000_000_000L; // a minute boundary

    static KeyValue kv(String k, String v) {
        return KeyValue.newBuilder().setKey(k).setValue(AnyValue.newBuilder().setStringValue(v)).build();
    }

    static KeyValue kv(String k, long v) {
        return KeyValue.newBuilder().setKey(k).setValue(AnyValue.newBuilder().setIntValue(v)).build();
    }

    static Resource res(String service) {
        return Resource.newBuilder().addAttributes(kv("service.name", service))
                .addAttributes(kv("deployment.environment.name", "prod")).addAttributes(kv("host.name", "h1")).build();
    }

    static Span span(String name, long startMs, KeyValue... attrs) {
        return Span.newBuilder().setTraceId(ByteString.copyFrom(new byte[16])).setSpanId(ByteString.copyFrom(new byte[8]))
                .setName(name).setStartTimeUnixNano(startMs * 1_000_000L).setEndTimeUnixNano((startMs + 5) * 1_000_000L)
                .addAllAttributes(List.of(attrs)).build();
    }

    static List<Observation> decode(String signal, byte[] payload) {
        List<Observation> out = new ArrayList<>();
        Observations.Stats st = Observations.decode("abcdefgh", signal, payload, NOW, out::add);
        assertFalse(st.malformed());
        return out;
    }

    @Test
    void spansAggregatePerOperationAndMinute() {
        byte[] p = ExportTraceServiceRequest.newBuilder().addResourceSpans(ResourceSpans.newBuilder().setResource(res("checkout"))
                .addScopeSpans(ScopeSpans.newBuilder()
                        .addSpans(span("GET /cart/123", NOW + 1000, kv("http.request.method", "GET"), kv("http.route", "/cart/{id}"), kv("http.response.status_code", 200)))
                        .addSpans(span("GET /cart/456", NOW + 2000, kv("http.method", "GET"), kv("http.route", "/cart/{id}"), kv("http.response.status_code", "500")))
                        .addSpans(span("SELECT orders", NOW + 3000, kv("db.system.name", "postgresql")))
                        .addSpans(span("SELECT orders", NOW - 61_000, kv("db.system.name", "postgresql")))))
                .build().toByteArray();
        List<Observation> out = decode("traces", p);
        assertEquals(3, out.size());
        Observation route = out.get(0);
        assertEquals("GET /cart/{id}", route.subject, "the deprecated method name resolves to the same subject");
        assertEquals("checkout", route.service);
        assertEquals("prod", route.environment);
        assertEquals("traces", route.signal);
        assertEquals(NOW, route.minute);
        assertEquals(2, route.records);
        Observation.Attr status = route.attrs.get(Observation.Attr.key("attribute", "http.response.status_code"));
        assertEquals(2, status.count);
        assertEquals(1L, status.types.get("int"));
        assertEquals(1L, status.types.get("string"));
        assertEquals(1, route.attrs.get(Observation.Attr.key("attribute", "http.method")).count);
        Observation.Attr host = route.attrs.get(Observation.Attr.key("resource", "host.name"));
        assertEquals(2, host.count, "resource attributes count once per record");
        assertEquals(1, Sketch.estimate(host.sketch));
        assertEquals("SELECT orders", out.get(1).subject);
        assertEquals(NOW - 120_000, out.get(2).minute, "late record in its own minute");
    }

    @Test
    void metricsByNameAndLogsByScope() {
        byte[] m = ExportMetricsServiceRequest.newBuilder().addResourceMetrics(ResourceMetrics.newBuilder().setResource(res("cart"))
                .addScopeMetrics(ScopeMetrics.newBuilder()
                        .addMetrics(Metric.newBuilder().setName("http.server.request.duration").setSum(Sum.newBuilder()
                                .addDataPoints(NumberDataPoint.newBuilder().setTimeUnixNano(NOW * 1_000_000L).addAttributes(kv("http.route", "/a")))
                                .addDataPoints(NumberDataPoint.newBuilder().setTimeUnixNano(NOW * 1_000_000L).addAttributes(kv("http.route", "/b")))))
                        .addMetrics(Metric.newBuilder().setName("queue.depth").setGauge(Gauge.newBuilder()
                                .addDataPoints(NumberDataPoint.newBuilder().setTimeUnixNano(NOW * 1_000_000L)))))).build().toByteArray();
        List<Observation> out = decode("metrics", m);
        assertEquals(2, out.size());
        assertEquals("http.server.request.duration", out.get(0).subject);
        assertEquals(2, Sketch.estimate(out.get(0).attrs.get("attribute/http.route").sketch));
        assertEquals("queue.depth", out.get(1).subject);

        byte[] l = ExportLogsServiceRequest.newBuilder().addResourceLogs(ResourceLogs.newBuilder().setResource(res("cart"))
                .addScopeLogs(ScopeLogs.newBuilder().setScope(InstrumentationScope.newBuilder().setName("com.shop.Cart"))
                        .addLogRecords(LogRecord.newBuilder().setObservedTimeUnixNano(NOW * 1_000_000L).addAttributes(kv("thread", "main"))))
                .addScopeLogs(ScopeLogs.newBuilder().addLogRecords(LogRecord.newBuilder().setTimeUnixNano(NOW * 1_000_000L)))).build().toByteArray();
        out = decode("logs", l);
        assertEquals(List.of("com.shop.Cart", "log"), out.stream().map(o -> o.subject).toList());
    }

    @Test
    void untrustedInputIsBoundedNotThrown() {
        List<Observation> out = new ArrayList<>();
        assertTrue(Observations.decode("abcdefgh", "traces", new byte[] {1, 2, 3, 4, 5}, NOW, out::add).malformed());
        assertTrue(Observations.decode("abcdefgh", "traces", null, NOW, out::add).malformed());
        assertTrue(Observations.decode("abcdefgh", "events", new byte[0], NOW, out::add).malformed());
        assertTrue(out.isEmpty());

        Span.Builder big = Span.newBuilder().setName("x".repeat(1000)).setStartTimeUnixNano((NOW + 3_600_000L) * 1_000_000L);
        for (int i = 0; i < 400; i++) big.addAttributes(kv("k" + i, i));
        big.addAttributes(kv("", 1));
        byte[] p = ExportTraceServiceRequest.newBuilder().addResourceSpans(ResourceSpans.newBuilder()
                .addScopeSpans(ScopeSpans.newBuilder().addSpans(big))).build().toByteArray();
        Observations.Stats st = Observations.decode("abcdefgh", "traces", p, NOW, out::add);
        assertEquals(1, out.size());
        Observation o = out.get(0);
        assertEquals("unknown_service", o.service);
        assertEquals(Observations.MAX_SUBJECT, o.subject.length());
        assertEquals(Observations.MAX_ATTRS_PER_RECORD, o.attrs.size());
        assertEquals(400 + 1 - Observations.MAX_ATTRS_PER_RECORD, st.attributesSkipped());
        assertEquals(NOW + Observations.MAX_FUTURE_MS, o.maxTs, "future timestamps are clamped");
    }

    @Test
    void eventTimeClamp() {
        assertEquals(NOW, Observations.eventTime(0, NOW));
        assertEquals(NOW - Observations.MAX_PAST_MS, Observations.eventTime(1, NOW));
        assertEquals(NOW - 1000, Observations.eventTime((NOW - 1000) * 1_000_000L, NOW));
    }
}
