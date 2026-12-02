package io.nochaos.oop.stream.patterns;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.nochaos.oop.stream.common.Keys;
import io.nochaos.oop.stream.common.SpanRecord;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.streaming.util.ProcessFunctionTestHarnesses;
import org.junit.jupiter.api.Test;

/**
 * Spans to rows through both stages: the demo's payment incident, where
 * checkout retries payment up to 3 times per request (any retry policy is
 * read from sibling CLIENT spans, no resend_count needed).
 */
class FailurePatternsFlowTest {
    static final long M = Thresholds.MINUTE_MS;
    static final long T0 = 1_791_500_000_000L - Math.floorMod(1_791_500_000_000L, M);

    static int ids;

    static SpanRecord span(int kind, String service, String trace, String parent, long startMs, boolean error) {
        SpanRecord s = new SpanRecord();
        s.tenant = "t1";
        s.environment = "prod";
        s.service = service;
        s.kind = kind;
        s.traceId = trace;
        s.spanId = String.format("%016x", ++ids);
        s.parentSpanId = parent;
        s.startNanos = startMs * 1_000_000L;
        s.endNanos = (startMs + 20) * 1_000_000L;
        s.error = error;
        s.httpMethod = "POST";
        s.httpRoute = kind == SpanRecord.KIND_SERVER ? "/checkout" : "/charge";
        if (kind == SpanRecord.KIND_CLIENT) s.serverAddress = "payment";
        return s;
    }

    @Test
    void retryStormFromSiblingAttempts() throws Exception {
        Random rnd = new Random(7);
        List<CallEvent> calls = new ArrayList<>();
        for (int minute = 0; minute < 11; minute++) {
            boolean incident = minute >= 5 && minute < 8;
            for (int r = 0; r < 60; r++) {
                long t = T0 + minute * M + r * 1000L;
                String trace = String.format("%032x", (long) minute * 1000 + r + 1);
                String server = String.format("%016x", (long) minute * 1000 + r + 1);
                calls.add(CallEvent.of(span(SpanRecord.KIND_SERVER, "checkout", trace, "", t, false)));
                int attempts = incident ? 3 : 1;
                for (int a = 0; a < attempts; a++) {
                    boolean fail = incident && (a < 2 || rnd.nextBoolean());
                    calls.add(CallEvent.of(span(SpanRecord.KIND_CLIENT, "checkout", trace, server, t + a * 100L, fail)));
                }
            }
        }
        var agg = ProcessFunctionTestHarnesses.forKeyedProcessFunction(new MinuteAggregator(), CallEvent::seriesKey, Types.STRING);
        var det = ProcessFunctionTestHarnesses.forKeyedProcessFunction(new PatternDetector(),
                (MinuteStats m) -> Keys.of(m.tenant, m.environment), Types.STRING);
        try (agg; det) {
            agg.setProcessingTime(T0);
            det.setProcessingTime(0);
            for (CallEvent c : calls) agg.processElement(c, 0);
            agg.setProcessingTime(T0 + 12 * M);
            List<MinuteStats> minutes = new ArrayList<>(agg.extractOutputValues());
            minutes.sort((a, b) -> Long.compare(a.minute, b.minute));
            assertEquals(22, minutes.size(), "11 minutes of calls and 11 of requests");
            for (MinuteStats m : minutes) det.processElement(m, 0);
            det.setProcessingTime(PatternDetector.TICK_MS);
            Map<String, Episode> rows = new LinkedHashMap<>();
            for (Episode e : det.extractOutputValues()) rows.put(e.id, e);
            assertEquals(1, rows.size(), rows.values().stream().map(e -> e.kind + " " + e.summary).toList().toString());
            Episode e = rows.values().iterator().next();
            assertEquals(Episode.RETRY_STORM, e.kind);
            assertEquals("POST /charge", e.operation);
            assertEquals(T0 + 5 * M, e.startedAt);
            assertEquals("resolved", e.status);
            assertEquals(T0 + 8 * M, e.endedAt);
            assertEquals(180, e.attempts[2], "60 requests a minute, 3 attempts each, for 3 minutes");
            assertTrue(e.summary.contains("3.0× per request; 67% of calls were retries"), e.summary);
            assertEquals(5, e.samples.size());
        }
    }
}
