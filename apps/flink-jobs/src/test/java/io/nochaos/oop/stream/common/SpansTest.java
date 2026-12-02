package io.nochaos.oop.stream.common;

import static org.junit.jupiter.api.Assertions.*;

import com.google.protobuf.ByteString;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.resource.v1.Resource;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import io.opentelemetry.proto.trace.v1.ScopeSpans;
import io.opentelemetry.proto.trace.v1.Span;
import io.opentelemetry.proto.trace.v1.Status;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class SpansTest {
    static final long NOW_MS = 1_800_000_000_000L;

    static KeyValue kv(String k, String v) {
        return KeyValue.newBuilder().setKey(k).setValue(AnyValue.newBuilder().setStringValue(v)).build();
    }

    static KeyValue kv(String k, long v) {
        return KeyValue.newBuilder().setKey(k).setValue(AnyValue.newBuilder().setIntValue(v)).build();
    }

    static ByteString id(int len, int seed) {
        byte[] b = new byte[len];
        b[len - 1] = (byte) seed;
        return ByteString.copyFrom(b);
    }

    static byte[] batch(Resource res, Span... spans) {
        return ExportTraceServiceRequest.newBuilder().addResourceSpans(ResourceSpans.newBuilder().setResource(res)
                .addScopeSpans(ScopeSpans.newBuilder().addAllSpans(List.of(spans)))).build().toByteArray();
    }

    static Span.Builder span(int seed) {
        long start = (NOW_MS - 1000) * 1_000_000L;
        return Span.newBuilder().setTraceId(id(16, 1)).setSpanId(id(8, seed)).setName("op")
                .setStartTimeUnixNano(start).setEndTimeUnixNano(start + 25_000_000L);
    }

    @Test
    void resolvesStableAndDeprecatedConventions() {
        Resource res = Resource.newBuilder().addAttributes(kv("service.name", "checkout"))
                .addAttributes(kv("deployment.environment", "prod")) // deprecated name
                .addAttributes(kv("service.version", "1.4.2")).build();
        Span server = span(1).setKind(Span.SpanKind.SPAN_KIND_SERVER)
                .addAttributes(kv("http.method", "POST")) // deprecated
                .addAttributes(kv("http.route", "/api/checkout"))
                .addAttributes(kv("http.response.status_code", 503))
                .setStatus(Status.newBuilder().setCode(Status.StatusCode.STATUS_CODE_ERROR).setMessage("boom"))
                .addEvents(Span.Event.newBuilder().setName("exception").addAttributes(kv("exception.type", "Timeout"))).build();
        Span db = span(2).setKind(Span.SpanKind.SPAN_KIND_CLIENT).setParentSpanId(id(8, 1))
                .addAttributes(kv("db.system", "postgresql")).addAttributes(kv("db.name", "orders")).build();
        List<SpanRecord> out = new ArrayList<>();
        Spans.Stats st = Spans.decode("abcdefgh", batch(res, server, db), NOW_MS, out::add);
        assertEquals(2, st.emitted());
        SpanRecord s = out.get(0);
        assertEquals("abcdefgh", s.tenant);
        assertEquals("prod", s.environment);
        assertEquals("1.4.2", s.serviceVersion);
        assertEquals("POST /api/checkout", s.operation());
        assertEquals(503, s.httpStatus);
        assertTrue(s.error && s.isRoot() && s.isServerSide());
        assertEquals("Timeout", s.exceptionType);
        assertEquals(25.0, s.durationMs(), 1e-9);
        SpanRecord d = out.get(1);
        assertEquals("postgresql", d.dbSystem);
        assertEquals("orders", d.dbNamespace);
        assertEquals("postgresql:orders", d.peer(), "system and name: another system's \"orders\" is another peer");
        assertTrue(d.isClientSide());
        assertEquals("0000000000000001", d.parentSpanId);
    }

    @Test
    void clientWithOnlyAUrlStillNamesItsPeer() {
        // Python requests on the old HTTP semconv sets http.url but no
        // net.peer.name: the URL host is the peer.
        Span c = span(3).setKind(Span.SpanKind.SPAN_KIND_CLIENT).setParentSpanId(id(8, 1))
                .addAttributes(kv("http.url", "http://Portal:8080/healthz?x=1")).build();
        Span bad = span(4).setKind(Span.SpanKind.SPAN_KIND_CLIENT).setParentSpanId(id(8, 1))
                .addAttributes(kv("http.url", "::not a url::")).build();
        Span server = span(5).setKind(Span.SpanKind.SPAN_KIND_SERVER).addAttributes(kv("url.full", "http://other/")).build();
        List<SpanRecord> out = new ArrayList<>();
        Resource gw = Resource.newBuilder().addAttributes(kv("service.name", "gateway")).build();
        Spans.decode("abcdefgh", batch(gw, c, bad, server), NOW_MS, out::add);
        assertEquals("portal", out.get(0).serverAddress);
        assertEquals("portal", out.get(0).peer());
        assertEquals("", out.get(1).serverAddress, "an unparsable URL names nothing");
        assertEquals("", out.get(2).serverAddress, "only client spans take their peer from the URL");
    }

    @Test
    void untrustedInputIsDroppedNotThrown() {
        assertTrue(Spans.decode("abcdefgh", new byte[] {1, 2, 3, 4, 5}, NOW_MS, s -> fail()).malformed());
        assertTrue(Spans.decode("abcdefgh", null, NOW_MS, s -> fail()).malformed());
        Resource res = Resource.getDefaultInstance();
        Span zeroTrace = span(1).setTraceId(ByteString.copyFrom(new byte[16])).build();
        Span shortId = span(2).setSpanId(ByteString.copyFrom(new byte[] {1})).build();
        long future = (NOW_MS + 3_600_000L) * 1_000_000L;
        Span fromFuture = span(3).setStartTimeUnixNano(future).setEndTimeUnixNano(future + 1).build();
        Span backwards = span(4).setEndTimeUnixNano(1).build();
        Span ok = span(5).setKindValue(42).build(); // unknown kind enum value
        List<SpanRecord> out = new ArrayList<>();
        Spans.Stats st = Spans.decode("abcdefgh", batch(res, zeroTrace, shortId, fromFuture, backwards, ok), NOW_MS, out::add);
        assertEquals(1, st.emitted());
        assertEquals(4, st.dropped());
        assertEquals(Semconv.UNKNOWN_SERVICE, out.get(0).service);
        assertEquals(SpanRecord.KIND_UNSPECIFIED, out.get(0).kind);
    }

    @Test
    void resilienceAttributes() {
        Span retry = span(1).setKind(Span.SpanKind.SPAN_KIND_CLIENT).addAttributes(kv("http.request.resend_count", 2))
                .addAttributes(kv("circuit_breaker.state", "OPEN")).build();
        Span bad = span(2).setKind(Span.SpanKind.SPAN_KIND_CLIENT).addAttributes(kv("http.request.resend_count", "x")).build();
        List<SpanRecord> out = new ArrayList<>();
        Spans.decode("abcdefgh", batch(Resource.getDefaultInstance(), retry, bad), NOW_MS, out::add);
        assertEquals(2, out.get(0).resendCount);
        assertEquals("OPEN", out.get(0).breakerState);
        assertEquals(-1, out.get(1).resendCount);
        assertEquals("", out.get(1).breakerState);
    }

    @Test
    void longValuesAreBounded() {
        Resource res = Resource.newBuilder().addAttributes(kv("service.name", "s".repeat(1000))).build();
        List<SpanRecord> out = new ArrayList<>();
        Spans.decode("abcdefgh", batch(res, span(1).setName("n".repeat(5000)).build()), NOW_MS, out::add);
        assertEquals(128, out.get(0).service.length());
        assertEquals(256, out.get(0).name.length());
        assertEquals(128, out.get(0).operation().length());
    }
}
