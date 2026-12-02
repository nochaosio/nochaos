package io.nochaos.oop.stream.patterns;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.nochaos.oop.stream.common.SpanRecord;
import org.junit.jupiter.api.Test;

class CallEventTest {
    static SpanRecord span(int kind) {
        SpanRecord s = new SpanRecord();
        s.tenant = "t1";
        s.environment = "prod";
        s.service = "checkout";
        s.kind = kind;
        s.name = "POST";
        s.traceId = "0af7651916cd43dd8448eb211c80319c";
        s.spanId = "b7ad6b7169203331";
        s.parentSpanId = "00f067aa0ba902b7";
        s.startNanos = 61_500_000_000L;
        s.endNanos = 61_620_000_000L;
        return s;
    }

    @Test
    void clientCallToPeer() {
        SpanRecord s = span(SpanRecord.KIND_CLIENT);
        s.serverAddress = "payment";
        s.httpMethod = "POST";
        s.httpRoute = "/charge";
        CallEvent e = CallEvent.of(s);
        assertEquals("payment", e.peer);
        assertEquals("POST /charge", e.operation);
        assertFalse(e.server);
        assertEquals(61_500, e.startMs);
        assertEquals(120.0, e.durationMs, 1e-9);
        assertEquals(-1, e.resendCount);
        assertEquals("", e.breakerState);
    }

    @Test
    void serverRequestHasNoPeer() {
        SpanRecord s = span(SpanRecord.KIND_SERVER);
        s.serverAddress = "checkout.internal";
        CallEvent e = CallEvent.of(s);
        assertTrue(e.server);
        assertEquals("", e.peer);
    }

    @Test
    void ignoresOtherKindsAndUnknownPeers() {
        assertNull(CallEvent.of(span(SpanRecord.KIND_INTERNAL)));
        assertNull(CallEvent.of(span(SpanRecord.KIND_PRODUCER)));
        assertNull(CallEvent.of(span(SpanRecord.KIND_CLIENT)), "a CLIENT span without a peer is no edge");
        SpanRecord noTenant = span(SpanRecord.KIND_SERVER);
        noTenant.tenant = "";
        assertNull(CallEvent.of(noTenant));
        assertNull(CallEvent.of(null));
    }

    @Test
    void serverErrorStatusCodeIsAFailure() {
        SpanRecord s = span(SpanRecord.KIND_CLIENT);
        s.peerService = "payment";
        s.httpStatus = 503;
        assertTrue(CallEvent.of(s).error);
        s.httpStatus = 404;
        assertFalse(CallEvent.of(s).error);
        s.error = true;
        assertTrue(CallEvent.of(s).error);
    }

    @Test
    void normalizesBreakerStates() {
        assertEquals("open", CallEvent.normalizeBreakerState("OPEN"));
        assertEquals("open", CallEvent.normalizeBreakerState("forced_open"));
        assertEquals("half_open", CallEvent.normalizeBreakerState("Half-Open"));
        assertEquals("half_open", CallEvent.normalizeBreakerState("HALF_OPEN"));
        assertEquals("closed", CallEvent.normalizeBreakerState("closed"));
        assertEquals("", CallEvent.normalizeBreakerState("purple"));
        assertEquals("", CallEvent.normalizeBreakerState(null));
    }

    @Test
    void seriesKeysSeparateEdgesFromRequestsAndTenants() {
        SpanRecord c = span(SpanRecord.KIND_CLIENT);
        c.serverAddress = "payment";
        SpanRecord sv = span(SpanRecord.KIND_SERVER);
        assertNotEquals(CallEvent.of(c).seriesKey(), CallEvent.of(sv).seriesKey());
        SpanRecord other = span(SpanRecord.KIND_CLIENT);
        other.serverAddress = "payment";
        other.tenant = "t2";
        assertNotEquals(CallEvent.of(c).seriesKey(), CallEvent.of(other).seriesKey());
        assertNotEquals(CallEvent.of(c).tenantKey(), CallEvent.of(other).tenantKey());
    }
}
