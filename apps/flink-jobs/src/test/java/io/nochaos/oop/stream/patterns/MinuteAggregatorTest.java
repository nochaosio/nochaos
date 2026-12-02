package io.nochaos.oop.stream.patterns;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.streaming.util.KeyedOneInputStreamOperatorTestHarness;
import org.apache.flink.streaming.util.ProcessFunctionTestHarnesses;
import org.junit.jupiter.api.Test;

class MinuteAggregatorTest {
    static final long M = Thresholds.MINUTE_MS;

    static CallEvent call(String trace, String parent, long startMs, boolean error) {
        CallEvent e = new CallEvent();
        e.tenant = "t1";
        e.environment = "prod";
        e.service = "checkout";
        e.peer = "payment";
        e.operation = "POST /charge";
        e.traceId = trace;
        e.parentSpanId = parent;
        e.startMs = startMs;
        e.durationMs = 10;
        e.error = error;
        return e;
    }

    static KeyedOneInputStreamOperatorTestHarness<String, CallEvent, MinuteStats> harness() throws Exception {
        var h = ProcessFunctionTestHarnesses.forKeyedProcessFunction(new MinuteAggregator(), CallEvent::seriesKey, Types.STRING);
        h.setProcessingTime(0);
        return h;
    }

    @Test
    void emitsEachMinuteOnceWithSlotsAndRetries() throws Exception {
        try (var h = harness()) {
            // Request p1 retried: two failures then a success.
            h.processElement(call("t1", "p1", 1_000, true), 0);
            h.processElement(call("t1", "p1", 2_000, true), 0);
            h.processElement(call("t1", "p1", 3_000, false), 0);
            // Request p2: one call. Request p3 fans out twice, both fine: not retries.
            h.processElement(call("t2", "p2", 15_000, false), 0);
            h.processElement(call("t3", "p3", 55_000, false), 0);
            h.processElement(call("t3", "p3", 55_500, false), 0);
            h.setProcessingTime(M);
            assertTrue(h.extractOutputValues().isEmpty(), "the minute is not over by the grace yet");
            h.setProcessingTime(M + MinuteAggregator.GRACE_MS + MinuteAggregator.TICK_MS);
            List<MinuteStats> out = h.extractOutputValues();
            assertEquals(1, out.size());
            MinuteStats m = out.get(0);
            assertEquals(0, m.minute);
            assertEquals(6, m.calls);
            assertEquals(2, m.errors);
            assertArrayEquals(new int[] {3, 1, 0, 0, 0, 2}, m.slotCalls);
            assertArrayEquals(new int[] {2, 0, 0, 0, 0, 0}, m.slotErrors);
            assertEquals(List.of("t1"), m.errorTraces);
            assertEquals(1, m.ops.size());
            OpStats op = m.ops.get(0);
            assertEquals(3, op.parents);
            assertEquals(1, op.retriedParents);
            assertEquals(2, op.retryCalls);
            assertArrayEquals(new long[] {1, 1, 1, 0, 0, 0}, op.attempts);
            assertEquals(List.of("t1"), op.retryTraces);
            h.processElement(call("late", "p9", 30_000, true), 0);
            assertEquals(1, h.extractOutputValues().size(), "a late span is still late after the series went quiet");
            h.setProcessingTime(M + MinuteAggregator.GRACE_MS + MinuteAggregator.TICK_MS + MinuteAggregator.LATE_KEEP_MS + MinuteAggregator.TICK_MS);
            assertEquals(0, h.numKeyedStateEntries(), "a quiet series leaves no state");
        }
    }

    @Test
    void lateSpansForAnEmittedMinuteAreDropped() throws Exception {
        try (var h = harness()) {
            h.processElement(call("a", "p", 1_000, false), 0);
            h.processElement(call("b", "q", M + 1_000, false), 0);
            h.setProcessingTime(M + MinuteAggregator.GRACE_MS + MinuteAggregator.TICK_MS);
            assertEquals(1, h.extractOutputValues().size(), "minute 0 emitted, minute 1 still open");
            h.processElement(call("c", "r", 2_000, true), 0);
            h.setProcessingTime(3 * M);
            List<MinuteStats> out = h.extractOutputValues();
            assertEquals(2, out.size());
            assertEquals(1, out.get(0).calls, "the late call did not change minute 0");
            assertEquals(M, out.get(1).minute);
        }
    }

    @Test
    void aBusyMinuteWaitsUntilIdleButNotForever() throws Exception {
        try (var h = harness()) {
            long t = 0;
            h.processElement(call("a", "p", 1_000, false), t);
            // Stragglers for minute 0 keep arriving every 2 s after it ended.
            for (t = M; t < M + MinuteAggregator.MAX_OPEN_MS; t += 2_000) {
                h.setProcessingTime(t);
                h.processElement(call("s" + t, "p" + t, 30_000, false), t);
            }
            h.setProcessingTime(t + MinuteAggregator.TICK_MS);
            assertEquals(1, h.extractOutputValues().size(), "flushed after MAX_OPEN_MS even if never idle");
        }
    }

    @Test
    void serverRequestsHaveNoOperationsAndOperationsAreCapped() throws Exception {
        try (var h = harness()) {
            CallEvent s = call("a", "", 1_000, true);
            s.server = true;
            s.peer = "";
            h.processElement(s, 0);
            for (int i = 0; i < MinuteAggregator.MAX_OPS + 10; i++) {
                CallEvent c = call("x" + i, "p" + i, 2_000, false);
                c.operation = "GET /item/" + i;
                h.processElement(c, 0);
            }
            h.setProcessingTime(2 * M);
            List<MinuteStats> out = h.extractOutputValues();
            assertEquals(2, out.size());
            MinuteStats server = out.stream().filter(m -> m.server).findFirst().orElseThrow();
            MinuteStats client = out.stream().filter(m -> !m.server).findFirst().orElseThrow();
            assertTrue(server.ops.isEmpty());
            assertEquals(1, server.errors);
            assertEquals(MinuteAggregator.MAX_OPS + 1, client.ops.size());
            OpStats other = client.ops.stream().filter(o -> o.operation.equals(MinuteAggregator.OTHER_OP)).findFirst().orElseThrow();
            assertEquals(10, other.calls);
        }
    }

    @Test
    void attemptsAcrossAMinuteBoundaryStayOneRequest() throws Exception {
        try (var h = harness()) {
            h.processElement(call("a", "p", 59_000, true), 0);
            h.processElement(call("a", "p", M + 1_000, true), 0);
            h.processElement(call("a", "p", M + 3_000, true), 0);
            h.setProcessingTime(3 * M);
            List<MinuteStats> out = h.extractOutputValues();
            assertEquals(2, out.size());
            assertEquals(1, out.get(0).ops.get(0).retriedParents, "counted in the minute of the first attempt");
            assertEquals(2, out.get(0).ops.get(0).retryCalls);
            assertEquals(0, out.get(1).ops.get(0).parents);
        }
    }

    @Test
    void breakerStatesOnSpansAreCounted() throws Exception {
        try (var h = harness()) {
            CallEvent open = call("a", "p", 1_000, true);
            open.breakerState = "open";
            CallEvent half = call("b", "q", 2_000, true);
            half.breakerState = "half_open";
            CallEvent closed = call("c", "r", 3_000, false);
            closed.breakerState = "closed";
            h.processElement(open, 0);
            h.processElement(half, 0);
            h.processElement(closed, 0);
            h.setProcessingTime(2 * M);
            MinuteStats m = h.extractOutputValues().get(0);
            assertEquals(2, m.breakerOpen);
            assertEquals(1, m.breakerClosed);
        }
    }
}
