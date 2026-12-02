package io.nochaos.oop.stream.common;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import io.opentelemetry.proto.metrics.v1.ExponentialHistogram;
import io.opentelemetry.proto.metrics.v1.ExponentialHistogramDataPoint;
import io.opentelemetry.proto.metrics.v1.Gauge;
import io.opentelemetry.proto.metrics.v1.Histogram;
import io.opentelemetry.proto.metrics.v1.HistogramDataPoint;
import io.opentelemetry.proto.metrics.v1.Metric;
import io.opentelemetry.proto.metrics.v1.NumberDataPoint;
import io.opentelemetry.proto.metrics.v1.ResourceMetrics;
import io.opentelemetry.proto.metrics.v1.ScopeMetrics;
import io.opentelemetry.proto.metrics.v1.Sum;
import io.opentelemetry.proto.metrics.v1.Summary;
import io.opentelemetry.proto.metrics.v1.SummaryDataPoint;
import io.opentelemetry.proto.resource.v1.Resource;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import io.opentelemetry.proto.trace.v1.ScopeSpans;
import io.opentelemetry.proto.trace.v1.Span;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.apache.flink.util.Collector;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.Test;

/**
 * MeteredBytes and OtlpCounts feed usage metering. TelemetrySource now parses each
 * OTLP payload once (Metering) instead of twice; these tests pin that every
 * figure is identical to the original two-parse code, copied verbatim below.
 */
class MeteringTest {

    // ------------------------------------------------ the code before #50

    /** OtlpCounts.count and MeteredBytes.count as they were, verbatim. */
    static final class Legacy {
        private static final ObjectMapper JSON = new ObjectMapper();

        static long items(String signal, byte[] payload) {
            try {
                return switch (signal) {
                    case "traces" -> {
                        long n = 0;
                        for (var rs : ExportTraceServiceRequest.parseFrom(payload).getResourceSpansList())
                            for (var ss : rs.getScopeSpansList()) n += ss.getSpansCount();
                        yield n;
                    }
                    case "logs" -> {
                        long n = 0;
                        for (var rl : ExportLogsServiceRequest.parseFrom(payload).getResourceLogsList())
                            for (var sl : rl.getScopeLogsList()) n += sl.getLogRecordsCount();
                        yield n;
                    }
                    case "metrics" -> {
                        long n = 0;
                        for (var rm : ExportMetricsServiceRequest.parseFrom(payload).getResourceMetricsList())
                            for (var sm : rm.getScopeMetricsList())
                                for (Metric m : sm.getMetricsList()) n += dataPoints(m);
                        yield n;
                    }
                    default -> 1;
                };
            } catch (Exception e) {
                return 0;
            }
        }

        static long dataPoints(Metric m) {
            return switch (m.getDataCase()) {
                case GAUGE -> m.getGauge().getDataPointsCount();
                case SUM -> m.getSum().getDataPointsCount();
                case HISTOGRAM -> m.getHistogram().getDataPointsCount();
                case EXPONENTIAL_HISTOGRAM -> m.getExponentialHistogram().getDataPointsCount();
                case SUMMARY -> m.getSummary().getDataPointsCount();
                default -> 0;
            };
        }

        private static void strip(Resource.Builder resource) {
            var attributes = resource.getAttributesList().stream()
                    .filter(a -> !a.getKey().equals("tenant.id") && !a.getKey().equals("deployment.environment.name"))
                    .toList();
            resource.clearAttributes().addAllAttributes(attributes);
        }

        static int bytes(String signal, byte[] payload) {
            try {
                return switch (signal) {
                    case "traces" -> {
                        var req = ExportTraceServiceRequest.parseFrom(payload).toBuilder();
                        for (var r : req.getResourceSpansBuilderList()) strip(r.getResourceBuilder());
                        yield req.build().getSerializedSize();
                    }
                    case "logs" -> {
                        var req = ExportLogsServiceRequest.parseFrom(payload).toBuilder();
                        for (var r : req.getResourceLogsBuilderList()) strip(r.getResourceBuilder());
                        yield req.build().getSerializedSize();
                    }
                    case "metrics" -> {
                        var req = ExportMetricsServiceRequest.parseFrom(payload).toBuilder();
                        for (var r : req.getResourceMetricsBuilderList()) strip(r.getResourceBuilder());
                        yield req.build().getSerializedSize();
                    }
                    case "events" -> {
                        var node = JSON.readTree(payload);
                        yield JSON.writeValueAsBytes(node.has("body") ? node.get("body") : node).length;
                    }
                    default -> 0;
                };
            } catch (Exception e) {
                throw new IllegalArgumentException("Cannot meter invalid " + signal + " payload", e);
            }
        }

        /** What TelemetrySource.Deserializer computed: items first, then bytes. */
        static long[] record(String signal, byte[] value) {
            long items = signal.equals("events") ? 1 : items(signal, value);
            return new long[] {bytes(signal, value), items};
        }
    }

    // ------------------------------------------------------------ fixtures

    static KeyValue attr(String k, String v) {
        return KeyValue.newBuilder().setKey(k).setValue(AnyValue.newBuilder().setStringValue(v)).build();
    }

    static Resource resource(boolean stamped) {
        var r = Resource.newBuilder().addAttributes(attr("service.name", "checkout")).addAttributes(attr("host.name", "ação-01"));
        if (stamped) r.addAttributes(attr("tenant.id", "abcdefgh")).addAttributes(attr("deployment.environment.name", "production"));
        return r.build();
    }

    static byte[] traces(boolean stamped) {
        var scope = ScopeSpans.newBuilder();
        for (int i = 0; i < 7; i++) scope.addSpans(Span.newBuilder().setName("span-" + i).setTraceId(com.google.protobuf.ByteString.copyFrom(new byte[16])));
        return ExportTraceServiceRequest.newBuilder()
                .addResourceSpans(ResourceSpans.newBuilder().setResource(resource(stamped)).addScopeSpans(scope).addScopeSpans(ScopeSpans.newBuilder().addSpans(Span.newBuilder().setName("x"))))
                .addResourceSpans(ResourceSpans.newBuilder().setResource(resource(false)).addScopeSpans(ScopeSpans.newBuilder().addSpans(Span.newBuilder().setName("y")).addSpans(Span.newBuilder().setName("z"))))
                .build().toByteArray();
    }

    static byte[] logs(boolean stamped) {
        var scope = ScopeLogs.newBuilder();
        for (int i = 0; i < 5; i++) scope.addLogRecords(LogRecord.newBuilder().setBody(AnyValue.newBuilder().setStringValue("line " + i + " ünïcödé")));
        return ExportLogsServiceRequest.newBuilder()
                .addResourceLogs(ResourceLogs.newBuilder().setResource(resource(stamped)).addScopeLogs(scope).addScopeLogs(ScopeLogs.newBuilder()))
                .build().toByteArray();
    }

    static byte[] metrics(boolean stamped) {
        NumberDataPoint p = NumberDataPoint.newBuilder().setAsDouble(1.5).build();
        var scope = ScopeMetrics.newBuilder()
                .addMetrics(Metric.newBuilder().setName("g").setGauge(Gauge.newBuilder().addDataPoints(p).addDataPoints(p)))
                .addMetrics(Metric.newBuilder().setName("s").setSum(Sum.newBuilder().addDataPoints(p).addDataPoints(p).addDataPoints(p)))
                .addMetrics(Metric.newBuilder().setName("h").setHistogram(Histogram.newBuilder().addDataPoints(HistogramDataPoint.newBuilder().setCount(4))))
                .addMetrics(Metric.newBuilder().setName("e").setExponentialHistogram(ExponentialHistogram.newBuilder().addDataPoints(ExponentialHistogramDataPoint.newBuilder()).addDataPoints(ExponentialHistogramDataPoint.newBuilder())))
                .addMetrics(Metric.newBuilder().setName("q").setSummary(Summary.newBuilder().addDataPoints(SummaryDataPoint.newBuilder())))
                .addMetrics(Metric.newBuilder().setName("empty"));
        return ExportMetricsServiceRequest.newBuilder()
                .addResourceMetrics(ResourceMetrics.newBuilder().setResource(resource(stamped)).addScopeMetrics(scope))
                .build().toByteArray();
    }

    static byte[] utf8(String s) { return s.getBytes(StandardCharsets.UTF_8); }

    record Case(String signal, byte[] payload) {}

    static List<Case> cases() {
        List<Case> out = new ArrayList<>();
        for (boolean stamped : new boolean[] {false, true}) {
            out.add(new Case("traces", traces(stamped)));
            out.add(new Case("logs", logs(stamped)));
            out.add(new Case("metrics", metrics(stamped)));
        }
        for (String s : List.of("traces", "logs", "metrics")) out.add(new Case(s, new byte[0]));
        out.add(new Case("events", utf8("{\"tenant_id\":\"abcdefgh\",\"environment\":\"production\",\"body\":{\"x\": 1, \"s\": \"ção\"}}")));
        out.add(new Case("events", utf8("{\"no_body\": [1, 2, 3]}")));
        out.add(new Case("unknown", utf8("whatever")));
        return out;
    }

    // --------------------------------------------------------------- tests

    @Test
    void measureMatchesTheTwoParseCodeOnEveryPayload() {
        for (Case c : cases()) {
            long[] before = Legacy.record(c.signal(), c.payload());
            Metering.Measure after = Metering.measure(c.signal(), c.payload());
            assertEquals(before[0], after.bytes(), c.signal() + " bytes");
            assertEquals(before[1], after.items(), c.signal() + " items");
        }
    }

    @Test
    void publicCountMethodsAreUnchanged() {
        for (Case c : cases()) {
            assertEquals(Legacy.bytes(c.signal(), c.payload()), MeteredBytes.count(c.signal(), c.payload()), c.signal());
            assertEquals(Legacy.items(c.signal(), c.payload()), OtlpCounts.count(c.signal(), c.payload()), c.signal());
        }
        // OtlpCounts never throws: an unparseable payload counts zero items.
        assertEquals(0, OtlpCounts.count("traces", new byte[] {(byte) 255}));
    }

    @Test
    void knownFigures() throws Exception {
        assertEquals(new Metering.Measure(MeteredBytes.count("traces", traces(false)), 10), Metering.measure("traces", traces(true)));
        assertEquals(new Metering.Measure(MeteredBytes.count("logs", logs(false)), 5), Metering.measure("logs", logs(true)));
        // 2 gauge + 3 sum + 1 histogram + 2 exponential + 1 summary; a metric without data counts 0.
        assertEquals(9, Metering.measure("metrics", metrics(true)).items());
        // Stamped routing attributes are not billed.
        assertEquals(ExportTraceServiceRequest.parseFrom(traces(false)).getSerializedSize(), Metering.measure("traces", traces(true)).bytes());
        assertEquals(new Metering.Measure(0, 0), Metering.measure("logs", new byte[0]));
        assertEquals(new Metering.Measure(utf8("{\"x\":1,\"s\":\"ção\"}").length, 1), Metering.measure("events", cases().get(9).payload()));
    }

    @Test
    void invalidPayloadsFailTheSameWay() {
        for (String s : List.of("traces", "logs", "metrics")) {
            byte[] bad = {(byte) 255};
            var before = assertThrows(IllegalArgumentException.class, () -> Legacy.record(s, bad));
            var after = assertThrows(IllegalArgumentException.class, () -> Metering.measure(s, bad));
            assertEquals(before.getMessage(), after.getMessage());
            assertEquals(before.getCause().getClass(), after.getCause().getClass());
        }
        var before = assertThrows(IllegalArgumentException.class, () -> Legacy.record("events", utf8("{not json")));
        var after = assertThrows(IllegalArgumentException.class, () -> Metering.measure("events", utf8("{not json")));
        assertEquals(before.getMessage(), after.getMessage());
    }

    @Test
    void deserializerEmitsTheSameRecord() {
        String[][] topics = {{"otlp.traces", "traces"}, {"otlp.logs", "logs"}, {"otlp.metrics", "metrics"}};
        for (String[] t : topics) {
            byte[] value = switch (t[1]) {
                case "traces" -> traces(true);
                case "logs" -> logs(true);
                default -> metrics(true);
            };
            for (boolean keep : new boolean[] {false, true}) {
                List<RawRecord> out = new ArrayList<>();
                new TelemetrySource.Deserializer(keep).deserialize(new ConsumerRecord<>(t[0], 0, 0L, utf8("abcdefgh"), value), collector(out));
                assertEquals(1, out.size());
                RawRecord r = out.get(0);
                long[] before = Legacy.record(t[1], value);
                assertEquals("abcdefgh", r.tenant);
                assertEquals(t[1], r.signal);
                assertEquals(before[0], r.bytes);
                assertEquals(before[1], r.items);
                assertSame(keep ? value : null, r.payload);
            }
        }
        List<RawRecord> out = new ArrayList<>();
        byte[] event = cases().get(9).payload();
        new TelemetrySource.Deserializer(false).deserialize(new ConsumerRecord<>("events.raw", 0, 0L, utf8("abcdefgh"), event), collector(out));
        assertEquals(Legacy.record("events", event)[0], out.get(0).bytes);
        assertEquals(1, out.get(0).items);
    }

    /** Logs whose attribute values nest past protobuf-java's 100-level recursion limit. */
    static byte[] deeplyNestedLogs(int depth) {
        AnyValue v = AnyValue.newBuilder().setStringValue("leaf").build();
        for (int i = 0; i < depth; i++) {
            v = AnyValue.newBuilder().setKvlistValue(io.opentelemetry.proto.common.v1.KeyValueList.newBuilder()
                    .addValues(KeyValue.newBuilder().setKey("k").setValue(v))).build();
        }
        return ExportLogsServiceRequest.newBuilder().addResourceLogs(ResourceLogs.newBuilder().addScopeLogs(ScopeLogs.newBuilder()
                .addLogRecords(LogRecord.newBuilder().addAttributes(KeyValue.newBuilder().setKey("deep").setValue(v))))).build().toByteArray();
    }

    @Test
    void unparseablePayloadNeverStopsTheJob() {
        // The 2026-11-05 incident: one such record crash-looped every job reading otlp.logs.
        byte[] deep = deeplyNestedLogs(150);
        assertThrows(IllegalArgumentException.class, () -> Metering.measure("logs", deep));
        for (byte[] bad : List.of(deep, new byte[] {(byte) 255})) {
            List<RawRecord> out = new ArrayList<>();
            assertDoesNotThrow(() -> new TelemetrySource.Deserializer(true)
                    .deserialize(new ConsumerRecord<>("otlp.logs", 5, 42L, utf8("abcdefgh"), bad), collector(out)));
            assertEquals(1, out.size());
            assertEquals(bad.length, out.get(0).bytes, "billed by raw size");
            assertEquals(0, out.get(0).items);
            assertSame(bad, out.get(0).payload);
        }
        // The next record goes through as before.
        List<RawRecord> out = new ArrayList<>();
        new TelemetrySource.Deserializer(false).deserialize(new ConsumerRecord<>("otlp.logs", 5, 43L, utf8("abcdefgh"), logs(true)), collector(out));
        assertEquals(Legacy.record("logs", logs(true))[1], out.get(0).items);
    }

    static Collector<RawRecord> collector(List<RawRecord> out) {
        return new Collector<>() {
            @Override public void collect(RawRecord r) { out.add(r); }
            @Override public void close() {}
        };
    }
}
