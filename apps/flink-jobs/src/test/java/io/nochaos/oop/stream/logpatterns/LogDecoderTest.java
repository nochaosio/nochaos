package io.nochaos.oop.stream.logpatterns;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.nochaos.oop.stream.common.RawRecord;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.common.v1.KeyValueList;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import io.opentelemetry.proto.resource.v1.Resource;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class LogDecoderTest {
    static final long KAFKA_MS = 1_800_000_000_000L;

    static KeyValue kv(String k, String v) {
        return KeyValue.newBuilder().setKey(k).setValue(AnyValue.newBuilder().setStringValue(v)).build();
    }

    static RawRecord raw(Resource res, LogRecord... recs) {
        byte[] b = ExportLogsServiceRequest.newBuilder().addResourceLogs(ResourceLogs.newBuilder().setResource(res)
                .addScopeLogs(ScopeLogs.newBuilder().addAllLogRecords(List.of(recs)))).build().toByteArray();
        return new RawRecord("tenant1", "logs", b.length, recs.length, KAFKA_MS, b);
    }

    static LogRecord.Builder rec(String body) {
        return LogRecord.newBuilder().setTimeUnixNano((KAFKA_MS - 1000) * 1_000_000L)
                .setBody(AnyValue.newBuilder().setStringValue(body));
    }

    static List<LogLine> decode(RawRecord r) {
        List<LogLine> out = new ArrayList<>();
        LogDecoder.decode(r, out::add);
        return out;
    }

    @Test
    void decodesServiceEnvironmentSeverityAndMasksTheBody() {
        Resource res = Resource.newBuilder().addAttributes(kv("service.name", "checkout"))
                .addAttributes(kv("deployment.environment", "staging")).build(); // deprecated name, resolved
        List<LogLine> out = decode(raw(res,
                rec("payment for bob@corp.io failed\n\tat Foo.bar(Foo.java:1)").setSeverityNumberValue(17).build(),
                rec("cart 42 updated").setSeverityText("INFO").build()));
        assertEquals(2, out.size());
        LogLine a = out.get(0);
        assertEquals("tenant1", a.tenant);
        assertEquals("checkout", a.service);
        assertEquals("staging", a.environment);
        assertEquals("payment for <email> failed", a.text);
        assertEquals(2, a.lines);
        assertEquals("error", a.severity);
        assertEquals(KAFKA_MS - 1000, a.ts);
        assertTrue(a.bytes > 0);
        assertEquals("info", out.get(1).severity);
        assertEquals("cart <num> updated", out.get(1).text);
    }

    @Test
    void recordsWithoutServiceOrBodyAreStillLines() {
        List<LogLine> out = decode(raw(Resource.getDefaultInstance(), LogRecord.newBuilder().build()));
        assertEquals(1, out.size());
        assertEquals("unknown_service", out.get(0).service);
        assertEquals("", out.get(0).text);
        assertEquals("unset", out.get(0).severity);
        assertEquals(KAFKA_MS, out.get(0).ts);
    }

    @Test
    void mapBodiesUseTheMessageOrAStableKeyRendering() {
        AnyValue withMsg = AnyValue.newBuilder().setKvlistValue(KeyValueList.newBuilder()
                .addValues(kv("user", "alice")).addValues(kv("msg", "user 7 logged in"))).build();
        AnyValue noMsg = AnyValue.newBuilder().setKvlistValue(KeyValueList.newBuilder()
                .addValues(kv("zeta", "1")).addValues(kv("alpha", "secret value"))).build();
        assertEquals("user 7 logged in", LogDecoder.body(withMsg));
        assertEquals("alpha=<*> zeta=<*>", LogDecoder.body(noMsg));
    }

    @Test
    void eventTimeIsBoundedAroundKafkaTime() {
        LogRecord past = LogRecord.newBuilder().setTimeUnixNano(1_000_000L).build();
        LogRecord future = LogRecord.newBuilder().setTimeUnixNano((KAFKA_MS + 3_600_000) * 1_000_000L).build();
        LogRecord observed = LogRecord.newBuilder().setObservedTimeUnixNano((KAFKA_MS - 5000) * 1_000_000L).build();
        assertEquals(KAFKA_MS - LogDecoder.MAX_PAST_MS, LogDecoder.eventTime(past, KAFKA_MS));
        assertEquals(KAFKA_MS + LogDecoder.MAX_FUTURE_MS, LogDecoder.eventTime(future, KAFKA_MS));
        assertEquals(KAFKA_MS - 5000, LogDecoder.eventTime(observed, KAFKA_MS));
    }

    @Test
    void malformedPayloadIsSkipped() {
        List<LogLine> out = new ArrayList<>();
        LogDecoder.decode(new RawRecord("t", "logs", 3, 1, KAFKA_MS, new byte[] {1, 2, 3}), out::add);
        LogDecoder.decode(new RawRecord("t", "logs", 0, 0, KAFKA_MS, null), out::add);
        assertTrue(out.isEmpty());
    }

    @Test
    void untrustedNamesAreBounded() {
        Resource res = Resource.newBuilder().addAttributes(kv("service.name", "s".repeat(1000)))
                .addAttributes(kv("deployment.environment.name", "e".repeat(1000))).build();
        LogLine l = decode(raw(res, rec("x").build())).get(0);
        assertEquals(LogDecoder.MAX_SERVICE, l.service.length());
        assertEquals(LogDecoder.MAX_ENVIRONMENT, l.environment.length());
        assertFalse(l.text.length() > Masker.MAX_BODY);
    }
}
