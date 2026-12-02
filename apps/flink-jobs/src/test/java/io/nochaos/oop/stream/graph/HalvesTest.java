package io.nochaos.oop.stream.graph;

import static io.nochaos.oop.stream.graph.GraphFixtures.span;
import static org.junit.jupiter.api.Assertions.*;

import io.nochaos.oop.stream.common.SpanRecord;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class HalvesTest {
    static List<EdgeHalf> halves(SpanRecord s) {
        List<EdgeHalf> out = new ArrayList<>();
        Halves.from(s, out::add);
        return out;
    }

    @Test
    void clientAndServerOfOneCallShareTheKey() {
        EdgeHalf c = halves(span("frontend", SpanRecord.KIND_CLIENT, "00000000000000aa", "0000000000000001")).get(0);
        EdgeHalf s = halves(span("checkout", SpanRecord.KIND_SERVER, "00000000000000bb", "00000000000000aa")).get(0);
        assertEquals(c.pairKey, s.pairKey);
        assertTrue(c.isClient());
        assertFalse(s.isClient());
        assertEquals(20, c.latencyMs, 1e-9);
        assertEquals(1_800_000_000_000L, c.timestampMs);
    }

    @Test
    void keysNeverCrossTenantsOrEnvironments() {
        EdgeHalf a = halves(span("t1", "production", "frontend", SpanRecord.KIND_CLIENT, "00000000000000aa", "")).get(0);
        EdgeHalf b = halves(span("t2", "production", "checkout", SpanRecord.KIND_SERVER, "00000000000000bb", "00000000000000aa")).get(0);
        EdgeHalf c = halves(span("t1", "staging", "checkout", SpanRecord.KIND_SERVER, "00000000000000bb", "00000000000000aa")).get(0);
        assertNotEquals(a.pairKey, b.pairKey);
        assertNotEquals(a.pairKey, c.pairKey);
    }

    @Test
    void rootServerGetsItsOwnKey() {
        EdgeHalf r1 = halves(span("frontend", SpanRecord.KIND_SERVER, "00000000000000a1", "")).get(0);
        EdgeHalf r2 = halves(span("frontend", SpanRecord.KIND_SERVER, "00000000000000a2", "")).get(0);
        assertTrue(r1.rootServer);
        assertNotEquals(r1.pairKey, r2.pairKey, "two entry points of a trace must not collide");
    }

    @Test
    void databaseClientNamesTheDatabase() {
        SpanRecord s = span("cart", SpanRecord.KIND_CLIENT, "00000000000000aa", "0000000000000001");
        s.dbSystem = "postgresql";
        s.dbNamespace = "orders";
        assertEquals("postgresql:orders", halves(s).get(0).dbName);
        // Same database name on another system is another node.
        s.dbSystem = "mongodb";
        assertEquals("mongodb:orders", halves(s).get(0).dbName);
        s.dbSystem = "";
        assertEquals("orders", halves(s).get(0).dbName);
        s.dbSystem = "postgresql";
        s.dbNamespace = "";
        assertEquals("postgresql", halves(s).get(0).dbName);
        s.dbSystem = "redis";
        s.dbNamespace = "0";
        assertEquals("redis", halves(s).get(0).dbName, "a numeric namespace is the Redis index, not a name");
    }

    @Test
    void clientPeerPrefersPeerServiceThenServerAddress() {
        SpanRecord s = span("checkout", SpanRecord.KIND_CLIENT, "00000000000000aa", "0000000000000001");
        s.serverAddress = "api.payments.example";
        assertEquals("api.payments.example", halves(s).get(0).peer);
        s.peerService = "payments";
        assertEquals("payments", halves(s).get(0).peer);
        assertEquals("", halves(s).get(0).dbName);
    }

    @Test
    void consumerPairsThroughEveryDistinctLink() {
        EdgeHalf p = halves(span("checkout", SpanRecord.KIND_PRODUCER, "00000000000000aa", "0000000000000001")).get(0);
        assertEquals(ConnectionType.MESSAGING, p.connectionType);
        SpanRecord c = span("fraud", SpanRecord.KIND_CONSUMER, "00000000000000cc", "");
        c.traceId = "11111111111111111111111111111111"; // consumer starts its own trace
        c.links.add(GraphFixtures.TRACE + ":00000000000000aa");
        c.links.add(GraphFixtures.TRACE + ":00000000000000aa");
        c.links.add(GraphFixtures.TRACE + ":00000000000000ab");
        c.links.add("garbage");
        List<EdgeHalf> hs = halves(c);
        assertEquals(2, hs.size());
        assertEquals(p.pairKey, hs.get(0).pairKey);
        assertTrue(hs.stream().allMatch(EdgeHalf::isMessaging));
        assertEquals(hs.get(0).spanIdentity, hs.get(1).spanIdentity);
    }

    @Test
    void consumerWithoutLinksUsesItsParentAndRootConsumerIsIgnored() {
        EdgeHalf h = halves(span("fraud", SpanRecord.KIND_CONSUMER, "00000000000000cc", "00000000000000aa")).get(0);
        EdgeHalf p = halves(span("checkout", SpanRecord.KIND_PRODUCER, "00000000000000aa", "")).get(0);
        assertEquals(p.pairKey, h.pairKey);
        assertEquals(0, Halves.from(span("fraud", SpanRecord.KIND_CONSUMER, "00000000000000cc", ""), x -> fail()));
    }

    @Test
    void clientWithParentAlsoMarksItsParent() {
        SpanRecord grpc = span("invoices", SpanRecord.KIND_CLIENT, "00000000000000aa", "0000000000000001");
        SpanRecord http = span("invoices", SpanRecord.KIND_CLIENT, "00000000000000bb", "00000000000000aa");
        List<EdgeHalf> hs = halves(http);
        assertEquals(2, hs.size());
        assertFalse(hs.get(0).nestedClient);
        assertTrue(hs.get(1).nestedClient);
        assertEquals(halves(grpc).get(0).pairKey, hs.get(1).pairKey, "the marker lands on the wrapper's call");
        // Root client spans, database calls and producers mark nothing.
        assertEquals(1, halves(span("invoices", SpanRecord.KIND_CLIENT, "00000000000000cc", "")).size());
        http.dbSystem = "postgresql";
        assertEquals(1, halves(http).size());
        assertEquals(1, halves(span("invoices", SpanRecord.KIND_PRODUCER, "00000000000000dd", "00000000000000aa")).size());
    }

    @Test
    void internalAndUnspecifiedSpansAreIgnored() {
        assertEquals(0, Halves.from(span("a", SpanRecord.KIND_INTERNAL, "00000000000000aa", "0000000000000001"), x -> fail()));
        assertEquals(0, Halves.from(span("a", SpanRecord.KIND_UNSPECIFIED, "00000000000000aa", "0000000000000001"), x -> fail()));
    }
}
