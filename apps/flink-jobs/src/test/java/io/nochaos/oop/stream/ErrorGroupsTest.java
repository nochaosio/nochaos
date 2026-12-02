package io.nochaos.oop.stream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;

import com.google.protobuf.ByteString;
import io.nochaos.oop.stream.common.RawRecord;
import io.nochaos.oop.stream.insights.ErrorGroups;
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

class ErrorGroupsTest {
    @Test
    void normalizeMergesVariableParts() {
        assertEquals("card declined for order A-<n>", ErrorGroups.normalize("card declined for order A-12345"));
        assertEquals("user <uuid> not found", ErrorGroups.normalize("user 1b4e28ba-2fa1-11d2-883f-0016d3cca427 not found"));
        assertEquals("timeout after <n>ms", ErrorGroups.normalize("timeout after 3000ms"));
    }

    @Test
    void normalizeMergesAlphanumericIds() {
        // OpenTelemetry Demo product ids: one group, not one per product.
        assertEquals("Product Not Found: <id>", ErrorGroups.normalize("Product Not Found: OLJCESPC7Z"));
        assertEquals("Product Not Found: <id>", ErrorGroups.normalize("Product Not Found: 6E92ZMYYFZ"));
        assertEquals("session <id> expired", ErrorGroups.normalize("session ab12cd34ef expired"));
        // Short tokens are not ids (their digits are numbers, as before).
        assertEquals("HTTP<n> stream reset after <n> frames", ErrorGroups.normalize("HTTP2 stream reset after 12 frames"));
        assertEquals("base<n> decode failed", ErrorGroups.normalize("base64 decode failed"));
        assertEquals("connection refused", ErrorGroups.normalize("connection refused"));
    }

    @Test
    void fingerprintSeparatesServiceAndEnvironment() {
        String a = ErrorGroups.fingerprint("t1", "prod", "payment", "PaymentDeclined", "card declined for order A-<n>");
        assertEquals(a, ErrorGroups.fingerprint("t1", "prod", "payment", "PaymentDeclined", "card declined for order A-<n>"));
        assertNotEquals(a, ErrorGroups.fingerprint("t1", "dev", "payment", "PaymentDeclined", "card declined for order A-<n>"));
        assertNotEquals(a, ErrorGroups.fingerprint("t2", "prod", "payment", "PaymentDeclined", "card declined for order A-<n>"));
    }

    static KeyValue kv(String k, AnyValue v) { return KeyValue.newBuilder().setKey(k).setValue(v).build(); }

    static List<String> typesOf(KeyValue status) {
        Span sp = Span.newBuilder().setName("GET /pay").setTraceId(ByteString.copyFrom(new byte[16])).setSpanId(ByteString.copyFrom(new byte[8]))
                .setStatus(Status.newBuilder().setCode(Status.StatusCode.STATUS_CODE_ERROR)).addAttributes(status).build();
        var req = ExportTraceServiceRequest.newBuilder().addResourceSpans(ResourceSpans.newBuilder()
                .setResource(Resource.newBuilder().addAttributes(kv("service.name", AnyValue.newBuilder().setStringValue("pay").build())))
                .addScopeSpans(ScopeSpans.newBuilder().addSpans(sp))).build();
        List<String> out = new ArrayList<>();
        ErrorGroups.from(new RawRecord("t1", "traces", 0, 1, 0, req.toByteArray()), e -> out.add(e.type));
        return out;
    }

    @Test
    void httpErrorWithoutExceptionIsTypedByItsStatusCodeWhateverTheAttributeType() {
        // SDKs send the status code as an integer; some as a string or a double.
        assertEquals(List.of("HTTP 503"), typesOf(kv("http.response.status_code", AnyValue.newBuilder().setIntValue(503).build())));
        assertEquals(List.of("HTTP 503"), typesOf(kv("http.response.status_code", AnyValue.newBuilder().setStringValue("503").build())));
        assertEquals(List.of("HTTP 503"), typesOf(kv("http.response.status_code", AnyValue.newBuilder().setDoubleValue(503).build())));
        // Older semantic conventions.
        assertEquals(List.of("HTTP 500"), typesOf(kv("http.status_code", AnyValue.newBuilder().setIntValue(500).build())));
        assertEquals(List.of("Error"), typesOf(kv("other", AnyValue.newBuilder().setIntValue(1).build())));
    }
}
