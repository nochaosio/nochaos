package io.nochaos.oop.stream.graph;

import static org.junit.jupiter.api.Assertions.*;

import java.util.List;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.streaming.api.operators.KeyedProcessOperator;
import org.apache.flink.streaming.runtime.streamrecord.StreamRecord;
import org.apache.flink.streaming.util.KeyedOneInputStreamOperatorTestHarness;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class EdgeMinuteFunctionTest {
    static final long T0 = 1_800_000_000_000L; // a minute boundary

    KeyedOneInputStreamOperatorTestHarness<String, ServiceEdge, EdgeBucket> h;

    void open(int maxTargets) throws Exception {
        h = new KeyedOneInputStreamOperatorTestHarness<>(
                new KeyedProcessOperator<>(new EdgeMinuteFunction(maxTargets)), ServiceEdge::callerKey, Types.STRING);
        h.open();
        h.setProcessingTime(T0);
    }

    @BeforeEach
    void setUp() throws Exception {
        open(10);
    }

    @AfterEach
    void tearDown() throws Exception {
        h.close();
    }

    static ServiceEdge edge(String server, long ts, boolean failed, double clientMs, double serverMs) {
        ServiceEdge e = new ServiceEdge();
        e.tenant = "t1";
        e.environment = "production";
        e.client = "frontend";
        e.server = server;
        e.connectionType = ConnectionType.RPC;
        e.failed = failed;
        e.clientLatencyMs = clientMs;
        e.serverLatencyMs = serverMs;
        e.hasClientLatency = true;
        e.hasServerLatency = serverMs >= 0;
        e.timestampMs = ts;
        return e;
    }

    void in(ServiceEdge e) throws Exception {
        h.processElement(new StreamRecord<>(e));
    }

    @Test
    void countsCallsErrorsAndBothLatenciesPerMinute() throws Exception {
        in(edge("cart", T0 + 1_000, false, 12, 8));
        in(edge("cart", T0 + 2_000, true, 300, 280));
        in(edge("cart", T0 + 61_000, false, 4, 3)); // next minute
        h.setProcessingTime(T0 + EdgeMinuteFunction.FLUSH_MS);
        List<EdgeBucket> out = h.extractOutputValues();
        assertEquals(2, out.size());
        EdgeBucket first = out.stream().filter(b -> b.minute == T0).findFirst().orElseThrow();
        assertEquals(2, first.calls);
        assertEquals(1, first.errors);
        assertEquals(312, first.clientHist.sumMs, 1e-9);
        assertEquals(288, first.serverHist.sumMs, 1e-9);
        assertEquals(2, first.clientHist.count);
        assertEquals("t1", first.tenant);
        assertEquals("production", first.environment);
    }

    @Test
    void flushesAbsoluteValuesOnlyForChangedBuckets() throws Exception {
        in(edge("cart", T0 + 1_000, false, 1, 1));
        h.setProcessingTime(T0 + 30_000);
        h.setProcessingTime(T0 + 60_000); // nothing changed: nothing written
        assertEquals(1, h.extractOutputValues().size());
        in(edge("cart", T0 + 2_000, false, 1, 1));
        h.setProcessingTime(T0 + 90_000);
        List<EdgeBucket> out = h.extractOutputValues();
        assertEquals(2, out.size());
        assertEquals(2, out.get(1).calls, "the second write carries the total, not the delta");
    }

    @Test
    void missingServerSideIsNotInvented() throws Exception {
        in(edge("redis", T0, false, 3, -1));
        h.setProcessingTime(T0 + 30_000);
        EdgeBucket b = h.extractOutputValues().get(0);
        assertEquals(1, b.clientHist.count);
        assertEquals(0, b.serverHist.count);
    }

    @Test
    void lateCallsAreDroppedAndOldBucketsEvicted() throws Exception {
        in(edge("cart", T0, false, 1, 1));
        h.setProcessingTime(T0 + 30_000);
        h.setProcessingTime(T0 + EdgeMinuteFunction.KEEP_MS + 60_000 + 30_000);
        int written = h.extractOutputValues().size();
        assertEquals(0, h.numKeyedStateEntries(), "final buckets and targets leave the state");
        in(edge("cart", T0 + 5_000, false, 1, 1)); // late for an evicted minute
        h.setProcessingTime(T0 + EdgeMinuteFunction.KEEP_MS + 200_000);
        assertEquals(written, h.extractOutputValues().size());
    }

    @Test
    void targetsPerCallerAreBounded() throws Exception {
        h.close();
        open(2);
        in(edge("10.0.0.1", T0, false, 1, -1));
        in(edge("10.0.0.2", T0, false, 1, -1));
        in(edge("10.0.0.3", T0, false, 1, -1));
        in(edge("10.0.0.1", T0, false, 1, -1)); // known target still counted
        h.setProcessingTime(T0 + 30_000);
        List<EdgeBucket> out = h.extractOutputValues();
        assertEquals(2, out.size());
        assertTrue(out.stream().noneMatch(b -> b.server.equals("10.0.0.3")));
    }

    @Test
    void minuteOfHandlesNegativeAndBoundaries() {
        assertEquals(T0, EdgeMinuteFunction.minuteOf(T0 + 59_999));
        assertEquals(-60_000, EdgeMinuteFunction.minuteOf(-1));
    }
}
