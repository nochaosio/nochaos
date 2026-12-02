package io.nochaos.oop.stream.patterns;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.nochaos.oop.stream.common.Keys;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.streaming.util.KeyedOneInputStreamOperatorTestHarness;
import org.apache.flink.streaming.util.ProcessFunctionTestHarnesses;
import org.junit.jupiter.api.Test;

class PatternDetectorTest {
    static final long M = Thresholds.MINUTE_MS;
    static final long BASE = 1_791_500_000_000L - Math.floorMod(1_791_500_000_000L, M);

    static long min(int i) { return BASE + i * M; }

    static MinuteStats stats(String tenant, String service, String peer, int minute, long calls, long errors, int firstErrorSlot) {
        MinuteStats m = new MinuteStats();
        m.tenant = tenant;
        m.environment = "prod";
        m.service = service;
        m.peer = peer;
        m.server = peer.isEmpty();
        m.minute = min(minute);
        m.calls = calls;
        m.errors = errors;
        spread(m.slotCalls, calls, 0);
        spread(m.slotErrors, errors, Math.max(0, firstErrorSlot));
        if (errors > 0) m.errorTraces.add(String.format("%032x", (long) (service + peer + minute).hashCode() & 0xffffffffL));
        return m;
    }

    /** Spreads n evenly over the slots from {@code from} on. */
    static void spread(int[] slots, long n, int from) {
        int k = slots.length - from;
        for (int i = from; i < slots.length; i++) slots[i] = (int) (n / k + (i - from < n % k ? 1 : 0));
    }

    static MinuteStats server(String svc, int minute, long calls, long errors, int firstErrorSlot) {
        return stats("t1", svc, "", minute, calls, errors, firstErrorSlot);
    }

    static MinuteStats edge(String caller, String callee, int minute, long calls, long errors, int firstErrorSlot) {
        MinuteStats m = stats("t1", caller, callee, minute, calls, errors, firstErrorSlot);
        OpStats op = new OpStats("POST /charge");
        op.calls = calls;
        op.errors = errors;
        for (long i = 0; i < calls; i++) op.addParent(1, 0, "");
        m.ops.add(op);
        return m;
    }

    static KeyedOneInputStreamOperatorTestHarness<String, MinuteStats, Episode> harness() throws Exception {
        var h = ProcessFunctionTestHarnesses.forKeyedProcessFunction(new PatternDetector(),
                (MinuteStats m) -> Keys.of(m.tenant, m.environment), Types.STRING);
        h.setProcessingTime(0);
        return h;
    }

    /** Latest row per id, as the upserts leave failure_patterns. */
    static Map<String, Episode> table(KeyedOneInputStreamOperatorTestHarness<String, MinuteStats, Episode> h) {
        Map<String, Episode> t = new LinkedHashMap<>();
        for (Episode e : h.extractOutputValues()) t.put(e.id, e);
        return t;
    }

    static List<Episode> of(Map<String, Episode> t, String kind) {
        return t.values().stream().filter(e -> e.kind.equals(kind)).toList();
    }

    static void feed(KeyedOneInputStreamOperatorTestHarness<String, MinuteStats, Episode> h, MinuteStats... ms) throws Exception {
        for (MinuteStats m : ms) h.processElement(m, 0);
    }

    @Test
    void retryStormIsOneEpisodeThatResolves() throws Exception {
        try (var h = harness()) {
            for (int i = 0; i < 5; i++) feed(h, edge("checkout", "payment", i, 60, 0, -1));
            for (int i = 5; i < 8; i++) {
                MinuteStats m = stats("t1", "checkout", "payment", i, 150, 100, 0);
                OpStats op = new OpStats("POST /charge");
                op.calls = 150;
                op.errors = 100;
                for (int p = 0; p < 50; p++) op.addParent(3, 2, "trace" + p);
                m.ops.add(op);
                feed(h, m);
            }
            Map<String, Episode> t = table(h);
            List<Episode> storms = of(t, Episode.RETRY_STORM);
            assertEquals(1, storms.size(), "three minutes of storm are one episode");
            Episode e = storms.get(0);
            assertEquals(Episode.id("t1", "prod", Episode.RETRY_STORM, "checkout", "payment", "POST /charge", min(5)), e.id);
            assertEquals("active", e.status);
            assertEquals(Episode.LIKELY, e.confidence, "inferred from sibling attempts");
            assertEquals(150, e.retriedParents);
            assertEquals(150, e.attempts[2]);
            assertEquals(5, e.samples.size());
            assertTrue(e.summary.startsWith("checkout retried payment POST /charge 3.0× per request; 67% of calls were retries"), e.summary);
            assertEquals("high", e.severity);
            assertEquals(3, e.points.size());

            for (int i = 8; i < 12; i++) feed(h, edge("checkout", "payment", i, 60, 0, -1));
            h.setProcessingTime(PatternDetector.TICK_MS);
            Episode done = table(h).get(e.id);
            assertEquals("resolved", done.status);
            assertEquals(min(8), done.endedAt, "ended at the end of the last minute with evidence");
        }
    }

    @Test
    void explicitResendCountsConfirmAStorm() throws Exception {
        try (var h = harness()) {
            MinuteStats m = stats("t1", "checkout", "payment", 0, 100, 60, 0);
            OpStats op = new OpStats("POST /charge");
            op.calls = 100;
            op.errors = 60;
            op.resends = 30;
            for (int p = 0; p < 12; p++) op.addParent(2, 2, "x" + p);
            m.ops.add(op);
            feed(h, m);
            Episode e = of(table(h), Episode.RETRY_STORM).get(0);
            assertEquals(Episode.CONFIRMED, e.confidence);
            assertTrue(Evidence.json(e).contains("http.request.resend_count"));
        }
    }

    @Test
    void lowTrafficAndOccasionalRetriesAreNoStorm() throws Exception {
        try (var h = harness()) {
            MinuteStats quiet = stats("t1", "cron", "payment", 0, 15, 10, 0);
            OpStats q = new OpStats("POST /charge");
            q.calls = 15;
            q.errors = 10;
            for (int p = 0; p < 5; p++) q.addParent(3, 2, "q" + p);
            quiet.ops.add(q);
            MinuteStats busy = stats("t1", "checkout", "payment", 0, 1000, 30, 0);
            OpStats b = new OpStats("POST /charge");
            b.calls = 1000;
            b.errors = 30;
            for (int p = 0; p < 15; p++) b.addParent(2, 1, "b" + p);
            busy.ops.add(b);
            feed(h, quiet, busy);
            assertTrue(of(table(h), Episode.RETRY_STORM).isEmpty(), "5 retried requests, and 1.5% retries, are not storms");
        }
    }

    /** checkout -> payment: 60 calls a minute, an error burst, no calls for 80 s, then back. */
    static void breakerScenario(KeyedOneInputStreamOperatorTestHarness<String, MinuteStats, Episode> h, boolean callerKeepsServing) throws Exception {
        for (int i = 0; i < 6; i++) feed(h, server("checkout", i, 100, 0, -1), edge("checkout", "payment", i, 60, 0, -1));
        MinuteStats burst = edge("checkout", "payment", 6, 30, 24, 0);
        burst.slotCalls = new int[] {10, 10, 10, 0, 0, 0};
        burst.slotErrors = new int[] {8, 8, 8, 0, 0, 0};
        feed(h, server("checkout", 6, callerKeepsServing ? 100 : 10, 0, -1), burst);
        feed(h, server("checkout", 7, callerKeepsServing ? 100 : 10, 0, -1));
        // No checkout -> payment record for minute 7: nothing was called.
        feed(h, server("checkout", 8, 100, 0, -1), edge("checkout", "payment", 8, 60, 0, -1));
    }

    @Test
    void inferredBreakerIsLikelyWhenTheCallerKeptServingAndCallsCameBack() throws Exception {
        try (var h = harness()) {
            breakerScenario(h, true);
            Map<String, Episode> t = table(h);
            List<Episode> breakers = of(t, Episode.CIRCUIT_BREAKER);
            assertEquals(1, breakers.size());
            Episode e = breakers.get(0);
            assertEquals(Episode.id("t1", "prod", Episode.CIRCUIT_BREAKER, "checkout", "payment", "", min(6)), e.id);
            assertEquals(Episode.LIKELY, e.confidence);
            assertTrue(e.inferred);
            assertEquals(0.8, e.errorRateBefore, 1e-9);
            assertEquals(60, e.callsPerMinBefore, 0.01);
            assertEquals(min(6) + 30_000, e.openStartMs);
            assertEquals(min(8), e.recoveredAtMs);
            assertEquals(1.0, e.callerTrafficRatio, 1e-9);
            assertTrue(e.summary.contains("kept serving requests"), e.summary);
            assertTrue(e.summary.contains("calls resumed"), e.summary);
            assertTrue(e.summary.contains("for 90 s"), e.summary);
            assertTrue(of(t, Episode.RETRY_STORM).isEmpty());
            assertTrue(of(t, Episode.CASCADE).isEmpty(), "checkout never failed its own requests");
        }
    }

    @Test
    void inferredBreakerStaysSuspectedWhenTheCallerAlsoWentQuiet() throws Exception {
        try (var h = harness()) {
            breakerScenario(h, false);
            Episode e = of(table(h), Episode.CIRCUIT_BREAKER).get(0);
            assertEquals(Episode.SUSPECTED, e.confidence, "less traffic overall also explains fewer calls");
            assertEquals(0.1, e.callerTrafficRatio, 1e-9);
        }
    }

    @Test
    void aSilentEdgeIsZeroFilledByTheClock() throws Exception {
        try (var h = harness()) {
            for (int i = 0; i < 6; i++) feed(h, server("checkout", i, 100, 0, -1), edge("checkout", "payment", i, 60, 0, -1));
            MinuteStats burst = edge("checkout", "payment", 6, 30, 24, 0);
            burst.slotCalls = new int[] {10, 10, 10, 0, 0, 0};
            burst.slotErrors = new int[] {8, 8, 8, 0, 0, 0};
            feed(h, burst);
            assertEquals(1, of(table(h), Episode.CIRCUIT_BREAKER).size(), "opened within the minute");
            // payment is never called again; only checkout's own requests arrive.
            for (int i = 7; i < 9; i++) feed(h, server("checkout", i, 100, 0, -1));
            h.setProcessingTime(PatternDetector.TICK_MS);
            Episode e = of(table(h), Episode.CIRCUIT_BREAKER).get(0);
            assertEquals("active", e.status);
            assertEquals(min(7), e.lastSeenMinute, "the silent minute 7 is part of the open breaker");
            assertEquals(0, e.recoveredAtMs);
            assertTrue(e.summary.contains("no recovery seen yet"), e.summary);
        }
    }

    @Test
    void explicitBreakerStateIsConfirmed() throws Exception {
        try (var h = harness()) {
            MinuteStats m = edge("checkout", "payment", 0, 40, 40, 0);
            m.breakerOpen = 35;
            feed(h, m);
            Episode e = of(table(h), Episode.CIRCUIT_BREAKER).get(0);
            assertEquals(Episode.CONFIRMED, e.confidence);
            assertEquals(35, e.explicitOpenCalls);
            assertTrue(Evidence.json(e).contains("\"detection\":\"explicit\""));
            assertEquals("high", e.severity);
        }
    }

    @Test
    void anOutageUnderSteadyCallsIsNoBreakerAndScatteredErrorsAreNothing() throws Exception {
        try (var h = harness()) {
            for (int i = 0; i < 5; i++) feed(h, server("checkout", i, 100, 2, 0), edge("checkout", "payment", i, 60, 1, 0));
            for (int i = 5; i < 9; i++) feed(h, server("checkout", i, 100, 2, 0), edge("checkout", "payment", i, 60, 50, 0));
            for (int i = 9; i < 30; i++) feed(h, server("checkout", i, 100, 2, 0), edge("checkout", "payment", i, 60, 1, 0));
            h.setProcessingTime(PatternDetector.TICK_MS);
            assertTrue(table(h).isEmpty(), "failing calls that keep coming are not a breaker, and checkout never failed: no cascade");
        }
    }

    /** frontend -> checkout -> payment; payment fails first, checkout 10 s later, frontend 20 s later. */
    static void cascadeScenario(KeyedOneInputStreamOperatorTestHarness<String, MinuteStats, Episode> h) throws Exception {
        for (int i = 0; i < 5; i++) {
            feed(h, server("payment", i, 100, 1, 0), edge("checkout", "payment", i, 100, 1, 0),
                    server("checkout", i, 100, 1, 0), edge("frontend", "checkout", i, 100, 1, 0), server("frontend", i, 100, 1, 0));
        }
        for (int i = 5; i < 7; i++) {
            feed(h, server("payment", i, 100, 50, 0), edge("checkout", "payment", i, 100, 50, 0),
                    server("checkout", i, 100, 30, 1), edge("frontend", "checkout", i, 100, 30, 1), server("frontend", i, 100, 20, 2));
        }
    }

    @Test
    void cascadeChainNamesTheRootSuspect() throws Exception {
        try (var h = harness()) {
            cascadeScenario(h);
            List<Episode> cascades = of(table(h), Episode.CASCADE);
            assertEquals(2, cascades.size());
            Episode pair = cascades.stream().filter(e -> e.caller.equals("checkout")).findFirst().orElseThrow();
            assertEquals("payment", pair.callee);
            assertEquals(Episode.LIKELY, pair.confidence, "payment's own requests failed first, 10 s earlier");
            assertEquals(10_000, pair.lagMs);
            assertEquals(List.of("payment", "checkout"), pair.hops.stream().map(x -> x.service).toList());

            Episode chain = cascades.stream().filter(e -> e.caller.equals("frontend")).findFirst().orElseThrow();
            assertEquals("checkout", chain.callee);
            assertEquals(List.of("payment", "checkout", "frontend"), chain.hops.stream().map(x -> x.service).toList());
            assertEquals("server", chain.hops.get(0).source);
            assertEquals(min(5), chain.hops.get(0).startedAt);
            assertEquals(min(5) + 20_000, chain.hops.get(2).startedAt);
            assertEquals("high", chain.severity);
            assertTrue(Evidence.json(chain).contains("\"root_suspect\":\"payment\""));
            assertTrue(chain.summary.startsWith("Errors in payment (50% vs 1% before) spread to checkout (30%), then frontend (20%) within 20 s"), chain.summary);
            assertEquals(Episode.id("t1", "prod", Episode.CASCADE, "frontend", "checkout", "", min(5)), chain.id);
        }
    }

    @Test
    void aCallerFailingFirstIsNoCascade() throws Exception {
        try (var h = harness()) {
            for (int i = 0; i < 5; i++) {
                feed(h, server("payment", i, 100, 1, 0), edge("checkout", "payment", i, 100, 1, 0), server("checkout", i, 100, 1, 0));
            }
            feed(h, server("checkout", 5, 100, 40, 0), server("payment", 5, 100, 1, 0), edge("checkout", "payment", 5, 100, 1, 0));
            feed(h, server("checkout", 6, 100, 40, 0), server("payment", 6, 100, 50, 0), edge("checkout", "payment", 6, 100, 50, 0));
            assertTrue(of(table(h), Episode.CASCADE).isEmpty(), "checkout failed a minute before payment");
        }
    }

    @Test
    void tenantsAreIsolated() throws Exception {
        try (var h = harness()) {
            for (String tenant : List.of("t1", "t2")) {
                MinuteStats m = stats(tenant, "checkout", "payment", 0, 40, 40, 0);
                m.breakerOpen = 10;
                feed(h, m);
            }
            Map<String, Episode> t = table(h);
            assertEquals(2, t.size());
            List<Episode> eps = List.copyOf(t.values());
            assertNotEquals(eps.get(0).id, eps.get(1).id);
            assertEquals(List.of("t1", "t2"), eps.stream().map(e -> e.tenant).sorted().toList());
        }
    }

    @Test
    void lateMinutesAreIgnoredAndIdleEnvironmentsAreCleared() throws Exception {
        try (var h = harness()) {
            MinuteStats m = edge("checkout", "payment", 3, 40, 40, 0);
            m.breakerOpen = 10;
            feed(h, m);
            MinuteStats old = edge("checkout", "payment", 2, 40, 40, 0);
            old.breakerOpen = 99;
            feed(h, old);
            assertEquals(10, of(table(h), Episode.CIRCUIT_BREAKER).get(0).explicitOpenCalls, "minute 2 came after minute 3");
            h.setProcessingTime(PatternDetector.IDLE_RESOLVE_MS + PatternDetector.TICK_MS);
            assertEquals("resolved", of(table(h), Episode.CIRCUIT_BREAKER).get(0).status, "the environment stopped sending");
            h.setProcessingTime(PatternDetector.IDLE_CLEAR_MS + 2 * PatternDetector.TICK_MS);
            assertEquals(0, h.numKeyedStateEntries());
        }
    }

    @Test
    void stateIsBoundedPerEnvironment() throws Exception {
        try (var h = harness()) {
            for (int i = 0; i < PatternDetector.MAX_EPISODES + 20; i++) {
                MinuteStats m = edge("svc" + i, "payment", 0, 40, 40, 0);
                m.breakerOpen = 1;
                feed(h, m);
            }
            assertEquals(PatternDetector.MAX_EPISODES, table(h).size());
            assertFalse(table(h).isEmpty());
        }
    }
}
