package io.nochaos.oop.stream.graph;

import static io.nochaos.oop.stream.graph.GraphFixtures.half;
import static org.junit.jupiter.api.Assertions.*;

import java.util.List;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.runtime.checkpoint.OperatorSubtaskState;
import org.apache.flink.streaming.api.operators.KeyedProcessOperator;
import org.apache.flink.streaming.runtime.streamrecord.StreamRecord;
import org.apache.flink.streaming.util.KeyedOneInputStreamOperatorTestHarness;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** The pairing replaces the connector's in-memory store, so it is tested on real keyed state. */
class EdgePairingFunctionTest {
    static final long TTL = 10_000, DEDUP = 20_000, MSG_TTL = 30_000;

    KeyedOneInputStreamOperatorTestHarness<String, EdgeHalf, ServiceEdge> h;

    static KeyedOneInputStreamOperatorTestHarness<String, EdgeHalf, ServiceEdge> harness(int maxConsumers) throws Exception {
        var t = new KeyedOneInputStreamOperatorTestHarness<>(
                new KeyedProcessOperator<>(new EdgePairingFunction(TTL, DEDUP, MSG_TTL, maxConsumers)), (EdgeHalf x) -> x.pairKey, Types.STRING);
        t.open();
        t.setProcessingTime(0);
        return t;
    }

    @BeforeEach
    void setUp() throws Exception {
        h = harness(1024);
    }

    @AfterEach
    void tearDown() throws Exception {
        h.close();
    }

    void in(EdgeHalf x) throws Exception {
        h.processElement(new StreamRecord<>(x));
    }

    List<ServiceEdge> out() {
        return h.extractOutputValues();
    }

    @Test
    void clientAndServerBecomeOneRpcEdgeInEitherOrder() throws Exception {
        EdgeHalf s = half("k1", EdgeHalf.SERVER, "checkout", 100);
        s.timestampMs = 1_010;
        EdgeHalf c = half("k1", EdgeHalf.CLIENT, "frontend", 120);
        in(s);
        in(c);
        assertEquals(1, out().size());
        ServiceEdge e = out().get(0);
        assertEquals("frontend", e.client);
        assertEquals("checkout", e.server);
        assertEquals(ConnectionType.RPC, e.connectionType);
        assertEquals("tenant1", e.tenant);
        assertEquals("production", e.environment);
        assertEquals(120, e.clientLatencyMs, 1e-9);
        assertEquals(100, e.serverLatencyMs, 1e-9);
        assertTrue(e.hasClientLatency && e.hasServerLatency);
        assertEquals(1_000, e.timestampMs, "the call starts at the earlier half");
    }

    @Test
    void halvesDelayedWithinTheTtlStillPair() throws Exception {
        in(half("k", EdgeHalf.CLIENT, "frontend", 5));
        h.setProcessingTime(TTL - 1);
        in(half("k", EdgeHalf.SERVER, "checkout", 4));
        assertEquals(1, out().size());
    }

    @Test
    void failureOnEitherSideFailsTheEdge() throws Exception {
        EdgeHalf s = half("k", EdgeHalf.SERVER, "checkout", 1);
        s.failed = true;
        in(half("k", EdgeHalf.CLIENT, "frontend", 1));
        in(s);
        assertTrue(out().get(0).failed);
    }

    @Test
    void databaseCallClosesOnTheClientAlone() throws Exception {
        EdgeHalf c = half("k", EdgeHalf.CLIENT, "cart", 3);
        c.dbName = "redis";
        in(c);
        ServiceEdge e = out().get(0);
        assertEquals("redis", e.server);
        assertEquals(ConnectionType.DATABASE, e.connectionType);
        assertTrue(e.hasClientLatency);
        assertFalse(e.hasServerLatency, "a database client cannot measure server latency");
    }

    @Test
    void unansweredClientWithPeerBecomesVirtualNodeOnExpiry() throws Exception {
        EdgeHalf c = half("k", EdgeHalf.CLIENT, "checkout", 50);
        c.peer = "api.payments.example";
        in(c);
        assertTrue(out().isEmpty());
        h.setProcessingTime(TTL);
        ServiceEdge e = out().get(0);
        assertEquals("api.payments.example", e.server);
        assertEquals(ConnectionType.VIRTUAL_NODE, e.connectionType);
        assertFalse(e.hasServerLatency);
    }

    static EdgeHalf nested(String key, String service) {
        EdgeHalf m = half(key, EdgeHalf.CLIENT, service, 1);
        m.nestedClient = true;
        return m;
    }

    @Test
    void clientThatOnlyWrapsAnotherClientIsNoVirtualNode() throws Exception {
        // .NET: the gRPC client span wraps the HttpClient span that the server answers.
        in(nested("k", "invoices")); // the inner span is exported first
        EdgeHalf grpc = half("k", EdgeHalf.CLIENT, "invoices", 50);
        grpc.peer = "customers";
        h.setProcessingTime(1_000);
        in(grpc);
        h.setProcessingTime(1_000 + TTL);
        assertTrue(out().isEmpty(), "a wrapper is not a call to an unknown peer");
        h.setProcessingTime(1_000 + TTL + DEDUP + 2 * TTL);
        assertEquals(0, h.numKeyedStateEntries(), "marker, expiry and tombstone leave no state behind");
    }

    @Test
    void markerOfAnotherServiceOrAnsweredCallChangesNothing() throws Exception {
        EdgeHalf c = half("k", EdgeHalf.CLIENT, "checkout", 50);
        c.peer = "api.payments.example";
        in(c);
        in(nested("k", "someone-else"));
        h.setProcessingTime(TTL);
        assertEquals(ConnectionType.VIRTUAL_NODE, out().get(0).connectionType);

        in(half("k2", EdgeHalf.CLIENT, "frontend", 5));
        in(nested("k2", "frontend"));
        in(half("k2", EdgeHalf.SERVER, "checkout", 4));
        assertEquals(ConnectionType.RPC, out().get(1).connectionType, "a marker never drops a real edge");
    }

    @Test
    void unansweredClientWithoutPeerInventsNothing() throws Exception {
        in(half("k", EdgeHalf.CLIENT, "checkout", 50));
        h.setProcessingTime(TTL);
        assertTrue(out().isEmpty());
        h.setProcessingTime(TTL + DEDUP + 1);
        assertEquals(0, h.numKeyedStateEntries(), "expiry and tombstone leave no state behind");
    }

    @Test
    void rootServerIsACallFromTheUserImmediately() throws Exception {
        EdgeHalf s = half("root", EdgeHalf.SERVER, "frontend", 30);
        s.rootServer = true;
        in(s);
        ServiceEdge e = out().get(0);
        assertEquals(ConnectionType.USER_NODE, e.client);
        assertEquals("frontend", e.server);
        assertEquals(ConnectionType.USER, e.connectionType);
        assertFalse(e.hasClientLatency);
        assertTrue(e.hasServerLatency);
        in(s); // exporter retry
        assertEquals(1, out().size());
    }

    @Test
    void replayOfACompletedCallDoesNotAddCalls() throws Exception {
        in(half("k", EdgeHalf.CLIENT, "frontend", 1));
        in(half("k", EdgeHalf.SERVER, "checkout", 1));
        in(half("k", EdgeHalf.SERVER, "checkout", 1));
        in(half("k", EdgeHalf.CLIENT, "frontend", 1));
        assertEquals(1, out().size());
    }

    @Test
    void repeatedPendingHalfKeepsTheFirstObservation() throws Exception {
        in(half("k", EdgeHalf.CLIENT, "frontend", 1));
        in(half("k", EdgeHalf.CLIENT, "frontend", 999));
        in(half("k", EdgeHalf.SERVER, "checkout", 1));
        assertEquals(1, out().get(0).clientLatencyMs, 1e-9);
    }

    @Test
    void expiredCallDoesNotEmitAgainWhenItsServerArrivesLate() throws Exception {
        EdgeHalf c = half("k", EdgeHalf.CLIENT, "checkout", 1);
        c.peer = "payment";
        in(c);
        h.setProcessingTime(TTL);
        in(half("k", EdgeHalf.SERVER, "payment", 1));
        assertEquals(1, out().size());
    }

    static EdgeHalf msg(String key, String side, String service, String id, long ts) {
        EdgeHalf x = half(key, side, service, 2);
        x.connectionType = ConnectionType.MESSAGING;
        x.spanIdentity = id;
        x.timestampMs = ts;
        return x;
    }

    @Test
    void consumerPairedWithProducerIsAMessagingEdgeAtConsumerTime() throws Exception {
        in(msg("m", EdgeHalf.CLIENT, "checkout", "p", 1_000));
        in(msg("m", EdgeHalf.SERVER, "fraud", "c1", 5_000));
        ServiceEdge e = out().get(0);
        assertEquals("checkout", e.client);
        assertEquals("fraud", e.server);
        assertEquals(ConnectionType.MESSAGING, e.connectionType);
        assertEquals(5_000, e.timestampMs);
    }

    @Test
    void fanOutPreservesEveryConsumerInAnyOrderAndDeduplicates() throws Exception {
        in(msg("m", EdgeHalf.SERVER, "fraud", "c1", 2));
        in(msg("m", EdgeHalf.SERVER, "email", "c2", 2));
        in(msg("m", EdgeHalf.SERVER, "email", "c2", 2)); // duplicate delivery
        assertTrue(out().isEmpty());
        in(msg("m", EdgeHalf.CLIENT, "checkout", "p", 1));
        in(msg("m", EdgeHalf.SERVER, "accounting", "c3", 3));
        in(msg("m", EdgeHalf.CLIENT, "checkout", "p", 1));
        assertEquals(3, out().size());
    }

    @Test
    void unreadMessageIsDroppedRatherThanInventingAConsumer() throws Exception {
        in(msg("m", EdgeHalf.CLIENT, "checkout", "p", 1));
        h.setProcessingTime(MSG_TTL);
        assertTrue(out().isEmpty());
        assertEquals(0, h.numKeyedStateEntries());
    }

    @Test
    void consumerLimitBoundsState() throws Exception {
        h.close();
        h = harness(2);
        in(msg("m", EdgeHalf.SERVER, "a", "c1", 1));
        in(msg("m", EdgeHalf.SERVER, "b", "c2", 1));
        in(msg("m", EdgeHalf.SERVER, "c", "c3", 1));
        in(msg("m", EdgeHalf.CLIENT, "checkout", "p", 1));
        assertEquals(2, out().size());
    }

    @Test
    void snapshotRestorePreservesPendingHalvesAndTombstones() throws Exception {
        in(half("pending", EdgeHalf.CLIENT, "frontend", 1));
        in(half("done", EdgeHalf.CLIENT, "frontend", 1));
        in(half("done", EdgeHalf.SERVER, "cart", 1));
        OperatorSubtaskState snap = h.snapshot(1, 1);
        h.close();
        h = new KeyedOneInputStreamOperatorTestHarness<>(
                new KeyedProcessOperator<>(new EdgePairingFunction(TTL, DEDUP, MSG_TTL, 1024)), (EdgeHalf x) -> x.pairKey, Types.STRING);
        h.setup();
        h.initializeState(snap);
        h.open();
        h.setProcessingTime(1);
        in(half("done", EdgeHalf.SERVER, "cart", 1)); // replayed after restore
        in(half("pending", EdgeHalf.SERVER, "checkout", 1));
        assertEquals(1, out().size());
        assertEquals("checkout", out().get(0).server);
    }

    @Test
    void rejectsNonPositiveHorizons() {
        assertThrows(IllegalArgumentException.class, () -> new EdgePairingFunction(0, 1, 1, 1));
        assertThrows(IllegalArgumentException.class, () -> new EdgePairingFunction(1, 1, 1, 0));
    }
}
