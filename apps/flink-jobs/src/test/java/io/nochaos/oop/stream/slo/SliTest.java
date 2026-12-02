package io.nochaos.oop.stream.slo;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.nochaos.oop.stream.common.SpanRecord;
import org.junit.jupiter.api.Test;

class SliTest {
    static SpanRecord span(int kind) {
        SpanRecord s = new SpanRecord();
        s.tenant = "t1";
        s.environment = "prod";
        s.service = "checkout";
        s.kind = kind;
        s.name = "GET /cart";
        s.httpMethod = "GET";
        s.httpRoute = "/cart";
        s.startNanos = 120_500L * 1_000_000L; // 120.5 s
        s.endNanos = s.startNanos + 42_000_000L;
        return s;
    }

    @Test
    void populationIsServerAndConsumerSpans() {
        assertTrue(Sli.isIndicator(span(SpanRecord.KIND_SERVER)));
        assertTrue(Sli.isIndicator(span(SpanRecord.KIND_CONSUMER)));
        assertFalse(Sli.isIndicator(span(SpanRecord.KIND_CLIENT)));
        assertFalse(Sli.isIndicator(span(SpanRecord.KIND_PRODUCER)));
        assertFalse(Sli.isIndicator(span(SpanRecord.KIND_INTERNAL)));
        assertFalse(Sli.isIndicator(null));
        SpanRecord noTenant = span(SpanRecord.KIND_SERVER);
        noTenant.tenant = "";
        assertFalse(Sli.isIndicator(noTenant));
        assertNull(Sli.event(span(SpanRecord.KIND_CLIENT)));
    }

    @Test
    void badIsErrorStatusOrServer5xx() {
        SpanRecord s = span(SpanRecord.KIND_SERVER);
        assertFalse(Sli.isBad(s));
        s.httpStatus = 404;
        assertFalse(Sli.isBad(s), "4xx is the caller's fault");
        s.httpStatus = 503;
        assertTrue(Sli.isBad(s));
        SpanRecord c = span(SpanRecord.KIND_CONSUMER);
        c.httpStatus = 503;
        assertFalse(Sli.isBad(c), "status codes apply to servers only");
        c.error = true;
        assertTrue(Sli.isBad(c));
    }

    @Test
    void eventUsesStartMinuteAndOperation() {
        SliEvent e = Sli.event(span(SpanRecord.KIND_SERVER));
        assertEquals(120_000L, e.minute);
        assertEquals("GET /cart", e.operation);
        assertEquals(42.0, e.durationMs, 1e-9);
        assertEquals("t1", e.tenant);
        assertEquals("prod", e.environment);
    }

    @Test
    void reservedOperationNamesAreEscaped() {
        assertEquals("(*)", Sli.operation("*"));
        assertEquals("(unnamed)", Sli.operation(""));
        assertEquals("(unnamed)", Sli.operation(null));
        assertEquals("GET /x", Sli.operation("GET /x"));
    }

    @Test
    void minuteFloorsNegativeAndPositive() {
        assertEquals(0L, Sli.minuteOf(59_999));
        assertEquals(60_000L, Sli.minuteOf(60_000));
        assertEquals(-60_000L, Sli.minuteOf(-1));
    }
}
