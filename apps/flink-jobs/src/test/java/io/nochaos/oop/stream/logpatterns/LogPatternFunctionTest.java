package io.nochaos.oop.stream.logpatterns;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentLinkedQueue;
import org.apache.flink.streaming.api.operators.KeyedProcessOperator;
import org.apache.flink.streaming.runtime.streamrecord.StreamRecord;
import org.apache.flink.streaming.util.KeyedOneInputStreamOperatorTestHarness;
import org.apache.flink.runtime.checkpoint.OperatorSubtaskState;
import org.apache.flink.api.common.typeinfo.Types;
import org.junit.jupiter.api.Test;

class LogPatternFunctionTest {
    static final long T0 = ServicePatternsTest.T0;
    static final long MIN = 60_000;

    static KeyedOneInputStreamOperatorTestHarness<String, LogLine, PatternSnapshot> harness(Settings s) throws Exception {
        var h = new KeyedOneInputStreamOperatorTestHarness<>(new KeyedProcessOperator<>(new LogPatternFunction(s)), LogLine::key, Types.STRING);
        h.setup();
        return h;
    }

    static List<PatternSnapshot> snapshots(ConcurrentLinkedQueue<Object> q) {
        List<PatternSnapshot> out = new ArrayList<>();
        for (Object o : q) {
            if (o instanceof StreamRecord<?> r && r.getValue() instanceof PatternSnapshot p) out.add(p);
        }
        return out;
    }

    @Test
    void stateAndRecordsArePojos() {
        for (Class<?> c : new Class<?>[] {ServicePatterns.class, ServicePatterns.Pattern.class, LogLine.class, PatternSnapshot.class, PatternEvent.class}) {
            assertTrue(org.apache.flink.api.common.typeinfo.TypeInformation.of(c) instanceof org.apache.flink.api.java.typeutils.PojoTypeInfo, c.getName());
        }
    }

    @Test
    void flushesAbsoluteSnapshotsAndEmitsNewEventsAsSideOutput() throws Exception {
        Settings s = new Settings();
        try (var h = harness(s)) {
            h.open();
            h.setProcessingTime(0);
            h.processElement(ServicePatternsTest.line("order 1 created", T0), 0);
            h.processElement(ServicePatternsTest.line("order 2 created", T0 + 1000), 0);
            h.processElement(ServicePatternsTest.line("kafka rebalance started", T0 + 20 * MIN), 0);
            assertTrue(snapshots(h.getOutput()).isEmpty());
            h.setProcessingTime(s.flushMs);
            List<PatternSnapshot> snaps = snapshots(h.getOutput());
            assertEquals(2, snaps.size());
            assertEquals(2, snaps.get(0).total);
            var events = h.getSideOutput(LogPatternFunction.EVENTS);
            assertEquals(1, events.size());
            assertEquals("new", events.peek().getValue().kind);
        }
    }

    @Test
    void templatesSurviveASnapshotAndRestore() throws Exception {
        Settings s = new Settings();
        OperatorSubtaskState snap;
        String id;
        try (var h = harness(s)) {
            h.open();
            h.processElement(ServicePatternsTest.line("order 1 created", T0), 0);
            h.setProcessingTime(s.flushMs);
            id = snapshots(h.getOutput()).get(0).id;
            snap = h.snapshot(1, 1);
        }
        try (var h = harness(s)) {
            h.initializeState(snap);
            h.open();
            // Same template after the learning period: neither new nor a second template.
            h.processElement(ServicePatternsTest.line("order 3 created", T0 + 20 * MIN), 0);
            h.setProcessingTime(2 * s.flushMs);
            List<PatternSnapshot> snaps = snapshots(h.getOutput());
            assertEquals(1, snaps.size());
            assertEquals(id, snaps.get(0).id);
            assertEquals(2, snaps.get(0).total);
            assertTrue(h.getSideOutput(LogPatternFunction.EVENTS) == null || h.getSideOutput(LogPatternFunction.EVENTS).isEmpty());
        }
    }
}
