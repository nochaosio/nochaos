package io.nochaos.oop.stream.slo;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.nochaos.oop.stream.common.Keys;
import io.nochaos.oop.stream.common.LatencyHistogram;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.streaming.api.operators.KeyedProcessOperator;
import org.apache.flink.streaming.util.KeyedOneInputStreamOperatorTestHarness;
import org.apache.flink.streaming.util.ProcessFunctionTestHarnesses;
import org.junit.jupiter.api.Test;

class SliAggregatorTest {
    static SliEvent ev(String op, long minute, boolean bad, double ms) {
        SliEvent e = new SliEvent();
        e.tenant = "t1";
        e.environment = "prod";
        e.service = "checkout";
        e.operation = op;
        e.minute = minute;
        e.bad = bad;
        e.durationMs = ms;
        return e;
    }

    static KeyedOneInputStreamOperatorTestHarness<String, SliEvent, SliRow.Batch> harness() throws Exception {
        var h = ProcessFunctionTestHarnesses.forKeyedProcessFunction(new SliAggregator(),
                (SliEvent e) -> Keys.of(e.tenant, e.environment, e.service), Types.STRING);
        h.setProcessingTime(0);
        return h;
    }

    /** Latest row per (operation, minute) over every flush so far, as the upserts would leave the table. */
    static Map<String, SliRow> table(KeyedOneInputStreamOperatorTestHarness<String, SliEvent, SliRow.Batch> h) {
        Map<String, SliRow> t = new HashMap<>();
        for (SliRow.Batch b : h.extractOutputValues()) {
            for (SliRow r : b.rows) {
                SliRow prev = t.get(r.operation + "@" + r.minute);
                if (prev == null || prev.total <= r.total) t.put(r.operation + "@" + r.minute, r);
            }
        }
        return t;
    }

    @Test
    void countsPerOperationAndAllOperationsRow() throws Exception {
        try (var h = harness()) {
            h.processElement(ev("GET /a", 60_000, false, 3), 0);
            h.processElement(ev("GET /a", 60_000, true, 30), 0);
            h.processElement(ev("GET /b", 60_000, false, 300), 0);
            h.processElement(ev("GET /b", 120_000, false, 20_000), 0);
            assertTrue(h.extractOutputValues().isEmpty(), "nothing before the flush");
            h.setProcessingTime(SliAggregator.FLUSH_MS);
            Map<String, SliRow> t = table(h);
            assertEquals(5, t.size());
            SliRow a = t.get("GET /a@60000");
            assertEquals(2, a.total);
            assertEquals(1, a.errors);
            assertEquals("t1", a.tenant);
            assertEquals("prod", a.environment);
            assertEquals("checkout", a.service);
            long[] hist = new long[LatencyHistogram.BOUNDS_MS.length + 1];
            hist[0] = 1; // 3 ms
            hist[3] = 1; // 30 ms -> (25, 50]
            assertArrayEquals(hist, a.hist);
            SliRow all = t.get("*@60000");
            assertEquals(3, all.total);
            assertEquals(1, all.errors);
            assertEquals(1, t.get("*@120000").total);
            assertEquals(1, t.get("GET /b@120000").hist[LatencyHistogram.BOUNDS_MS.length], "over 10 s goes to the open bucket");
        }
    }

    @Test
    void flushesOnlyChangedMinutesWithAbsoluteCounts() throws Exception {
        try (var h = harness()) {
            h.processElement(ev("op", 60_000, false, 1), 0);
            h.setProcessingTime(SliAggregator.FLUSH_MS);
            assertEquals(1, h.extractOutputValues().size());
            h.setProcessingTime(2 * SliAggregator.FLUSH_MS);
            assertEquals(1, h.extractOutputValues().size(), "no change, no batch");
            h.processElement(ev("op", 60_000, false, 1), 0);
            h.setProcessingTime(3 * SliAggregator.FLUSH_MS);
            List<SliRow.Batch> out = h.extractOutputValues();
            assertEquals(2, out.size());
            assertEquals(2, out.get(1).rows.get(0).total, "absolute, not a delta");
            assertEquals(2, out.get(1).rows.size());
        }
    }

    @Test
    void lateSpansBeyondRetentionAreDroppedAndOldMinutesEvicted() throws Exception {
        try (var h = harness()) {
            long m0 = 600_000L;
            h.processElement(ev("op", m0, false, 1), 0);
            long later = m0 + SliAggregator.RETAIN_MS + Sli.MINUTE_MS;
            h.processElement(ev("op", later, false, 1), 0);
            h.processElement(ev("op", m0, false, 1), 0); // too late now: dropped
            h.setProcessingTime(SliAggregator.FLUSH_MS);
            Map<String, SliRow> t = table(h);
            assertEquals(1, t.get("op@" + m0).total);
            // A late span inside the retention still counts.
            h.processElement(ev("op", later - SliAggregator.RETAIN_MS, false, 1), 0);
            h.setProcessingTime(2 * SliAggregator.FLUSH_MS);
            assertEquals(1, table(h).get("op@" + (later - SliAggregator.RETAIN_MS)).total);
        }
    }

    @Test
    void idleServiceLosesItsState() throws Exception {
        try (var h = harness()) {
            h.processElement(ev("op", 60_000, false, 1), 0);
            for (long t = SliAggregator.FLUSH_MS; t <= SliAggregator.IDLE_MS + SliAggregator.FLUSH_MS; t += SliAggregator.FLUSH_MS) {
                h.setProcessingTime(t);
            }
            assertEquals(0, h.numKeyedStateEntries());
            assertEquals(0, h.numProcessingTimeTimers());
            assertEquals(1, table(h).get("op@60000").total, "flushed before it was cleared");
        }
    }

    @Test
    void stateSurvivesSnapshotAndRestore() throws Exception {
        org.apache.flink.runtime.checkpoint.OperatorSubtaskState snap;
        try (var h = harness()) {
            h.processElement(ev("op", 60_000, true, 1), 0);
            snap = h.snapshot(1, 0);
        }
        try (var h = new KeyedOneInputStreamOperatorTestHarness<>(new KeyedProcessOperator<>(new SliAggregator()),
                (SliEvent e) -> Keys.of(e.tenant, e.environment, e.service), Types.STRING)) {
            h.setProcessingTime(0);
            h.initializeState(snap);
            h.open();
            h.processElement(ev("op", 60_000, false, 1), 0);
            h.setProcessingTime(SliAggregator.FLUSH_MS);
            SliRow r = table(h).get("op@60000");
            assertEquals(2, r.total);
            assertEquals(1, r.errors);
        }
    }
}
