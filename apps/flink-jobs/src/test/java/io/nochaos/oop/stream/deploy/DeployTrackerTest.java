package io.nochaos.oop.stream.deploy;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.nochaos.oop.stream.common.Keys;
import io.nochaos.oop.stream.common.SpanRecord;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.BiConsumer;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.api.java.functions.KeySelector;
import org.apache.flink.runtime.checkpoint.OperatorSubtaskState;
import org.apache.flink.streaming.api.operators.KeyedProcessOperator;
import org.apache.flink.streaming.util.KeyedOneInputStreamOperatorTestHarness;
import org.junit.jupiter.api.Test;

class DeployTrackerTest {
    static final long MIN = 60_000L;
    /** Event time origin, aligned to 5 minutes. */
    static final long T0 = 1_800_000_000_000L - 1_800_000_000_000L % (5 * MIN);
    static final ObjectMapper JSON = new ObjectMapper();

    static SpanRecord span(String tenant, String service, String version, String route, long ts, double ms, boolean error) {
        SpanRecord s = new SpanRecord();
        s.tenant = tenant;
        s.environment = "production";
        s.service = service;
        s.serviceVersion = version;
        s.kind = SpanRecord.KIND_SERVER;
        s.name = "GET " + route;
        s.httpMethod = "GET";
        s.httpRoute = route;
        s.startNanos = ts * 1_000_000L;
        s.endNanos = s.startNanos + (long) (ms * 1_000_000L);
        s.error = error;
        return s;
    }

    static KeyedOneInputStreamOperatorTestHarness<String, SpanRecord, DeploymentUpdate> harness() throws Exception {
        var h = new KeyedOneInputStreamOperatorTestHarness<>(new KeyedProcessOperator<>(new DeployTracker()),
                (KeySelector<SpanRecord, String>) SpanRecord::serviceKey, Types.STRING);
        h.open();
        return h;
    }

    /** Feeds event-time minutes [from, to), advancing processing time one minute per event minute (fires the flush). */
    static final class Sim {
        KeyedOneInputStreamOperatorTestHarness<String, SpanRecord, DeploymentUpdate> h;
        long proc = 1_000;

        Sim(KeyedOneInputStreamOperatorTestHarness<String, SpanRecord, DeploymentUpdate> h) throws Exception {
            this.h = h;
            h.setProcessingTime(proc);
        }

        void run(int from, int to, BiConsumer<Integer, List<SpanRecord>> gen) throws Exception {
            for (int m = from; m < to; m++) {
                List<SpanRecord> spans = new ArrayList<>();
                gen.accept(m, spans);
                for (SpanRecord s : spans) h.processElement(s, s.startMs());
                proc += MIN;
                h.setProcessingTime(proc);
            }
        }

        List<DeploymentUpdate> out() { return h.extractOutputValues(); }

        DeploymentUpdate last() {
            List<DeploymentUpdate> o = out();
            assertFalse(o.isEmpty(), "no deployment update");
            return o.get(o.size() - 1);
        }
    }

    /** n spans of a route in minute m: the first `slow` at slowMs, the first `errors` failed. */
    static void add(List<SpanRecord> out, String version, String route, int m, int n, double ms, int slow, double slowMs, int errors) {
        for (int i = 0; i < n; i++) {
            long ts = T0 + m * MIN + i * (MIN / Math.max(1, n));
            out.add(span("t1", "checkout", version, route, ts, i < slow ? slowMs : ms, i < errors));
        }
    }

    static Map<String, DeploymentUpdate.Op> ops(DeploymentUpdate u) {
        Map<String, DeploymentUpdate.Op> m = new HashMap<>();
        for (DeploymentUpdate.Op o : u.ops) m.put(o.operation, o);
        return m;
    }

    static void steady(List<SpanRecord> out, String version, int m) {
        add(out, version, "/a", m, 20, 40, 0, 0, 0);
        add(out, version, "/b", m, 20, 40, 0, 0, 0);
    }

    /** v1 for 30 minutes, then a full rollout of v2 whose /a has a slow tail (p95 only). */
    static void fullRolloutTail(Sim sim, int from, int to) throws Exception {
        sim.run(from, to, (m, out) -> {
            if (m < 30) {
                steady(out, "1.4.2", m);
            } else {
                add(out, "1.5.0", "/a", m, 20, 40, 2, 400, 0);
                add(out, "1.5.0", "/b", m, 20, 40, 0, 0, 0);
            }
        });
    }

    @Test
    void fullRolloutWithATailRegressionIsJudgedAgainstTheBaseline() throws Exception {
        Sim sim = new Sim(harness());
        fullRolloutTail(sim, 0, 64);
        List<DeploymentUpdate> all = sim.out();
        long start = T0 + 30 * MIN;
        DeploymentUpdate first = all.get(0);
        assertEquals("1.5.0", first.version);
        assertEquals("1.4.2", first.previousVersion);
        assertEquals(start, first.startedAt);
        assertEquals(Keys.id("t1", "production", "checkout", "1.5.0"), first.id);
        assertEquals(Verdicts.PENDING, first.verdict);
        assertEquals(DeployTracker.IN_PROGRESS, first.status);

        // Checkpoints at +5, +15 and +30 minutes, each decided once.
        List<Long> decided = all.stream().map(u -> u.verdictAt).filter(t -> t > 0).distinct().toList();
        assertEquals(List.of(start + 5 * MIN, start + 15 * MIN, start + 30 * MIN), decided);

        DeploymentUpdate u = sim.last();
        assertEquals(Verdicts.REGRESSION, u.verdict);
        assertEquals(Verdicts.BASELINE, u.comparison);
        assertEquals(DeployTracker.COMPLETED, u.status);
        assertEquals(1.0, u.newShare, 1e-9);
        var a = ops(u).get("GET /a");
        assertEquals(Verdicts.REGRESSION, a.verdict);
        assertEquals("compared with baseline", a.reasons.get(0));
        assertTrue(a.reasons.get(1).startsWith("p95 latency +"), a.reasons.toString());
        assertEquals(2, a.reasons.size(), "the median did not move: " + a.reasons);
        assertEquals(Verdicts.NEUTRAL, ops(u).get("GET /b").verdict);

        JsonNode base = JSON.readTree(a.baseline), cand = JSON.readTree(a.candidate), conc = JSON.readTree(a.concurrent);
        assertEquals(600, base.get("count").asLong(), "30 minutes x 20 before the deploy");
        assertEquals(600, cand.get("count").asLong(), "30 minutes x 20 after the deploy");
        assertEquals(0, conc.get("count").asLong());
        JsonNode sum = JSON.readTree(u.summary);
        assertTrue(sum.get("final").asBoolean());
        assertEquals(30, sum.get("checkpoint_min").asInt());
        assertEquals(1200, sum.get("candidate").get("count").asLong());
        assertEquals(1, sum.get("verdicts").get("regression").asInt());
        JsonNode tl = sum.get("timeline");
        assertTrue(tl.size() >= 60, "30 minutes before + 30 after: " + tl.size());
        assertEquals(40, tl.get(0).get("prev_count").asLong());
        assertEquals(40, tl.get(tl.size() - 1).get("new_count").asLong());

        // Done: the tracker forgets the deployment, no more updates.
        int n = sim.out().size();
        fullRolloutTail(sim, 64, 70);
        assertEquals(n, sim.out().size());
    }

    @Test
    void theMinutesJustBeforeTheDeployCountInTheBaseline() throws Exception {
        // The previous version served only 3 minutes, all in the 5-minute
        // slot the deploy falls in (minutes 30-34, deploy at 33). Those minutes are
        // the whole baseline; without them the verdict would be inconclusive.
        Sim sim = new Sim(harness());
        sim.run(0, 70, (m, out) -> {
            if (m >= 30 && m < 33) {
                steady(out, "1.4.2", m);
            } else if (m >= 33 && m < 63) {
                add(out, "1.5.0", "/a", m, 20, 40, 10, 900, 4);
                add(out, "1.5.0", "/b", m, 20, 40, 0, 0, 0);
            }
        });
        DeploymentUpdate u = sim.last();
        assertEquals("1.4.2", u.previousVersion);
        assertEquals(Verdicts.BASELINE, u.comparison);
        var a = ops(u).get("GET /a");
        assertEquals(60, JSON.readTree(a.baseline).get("count").asLong(), "3 minutes x 20 before the deploy");
        assertEquals(0, JSON.readTree(a.concurrent).get("count").asLong());
        assertEquals(Verdicts.REGRESSION, u.verdict);
    }

    @Test
    void canaryErrorsAreComparedWithConcurrentTrafficAndARollbackIsDetected() throws Exception {
        Sim sim = new Sim(harness());
        sim.run(0, 64, (m, out) -> {
            if (m < 30 || m >= 45) {
                steady(out, "1.4.2", m);
            } else {
                add(out, "1.4.2", "/a", m, 14, 40, 0, 0, 0);
                add(out, "1.4.2", "/b", m, 14, 40, 0, 0, 0);
                add(out, "1.5.0", "/a", m, 6, 40, 0, 0, 1); // 1 in 6 fails
                add(out, "1.5.0", "/b", m, 6, 40, 0, 0, 0);
            }
        });
        List<DeploymentUpdate> all = sim.out();
        long start = T0 + 30 * MIN;
        DeploymentUpdate at5 = all.stream().filter(u -> u.verdictAt == start + 5 * MIN).findFirst().orElseThrow();
        assertEquals(Verdicts.INCONCLUSIVE, at5.verdict, "30 requests of the new version are not enough");
        assertEquals(0.3, at5.newShare, 1e-9);

        DeploymentUpdate u = sim.last();
        assertEquals(DeployTracker.ROLLED_BACK, u.status);
        assertEquals(Verdicts.REGRESSION, u.verdict);
        assertEquals(Verdicts.CONCURRENT, u.comparison);
        assertEquals(0.0, u.newShare, 1e-9);
        var a = ops(u).get("GET /a");
        assertEquals(Verdicts.REGRESSION, a.verdict);
        assertEquals("compared with concurrent", a.reasons.get(0));
        assertTrue(a.reasons.get(1).startsWith("error rate +"), a.reasons.toString());
        assertEquals(Verdicts.NEUTRAL, ops(u).get("GET /b").verdict);
        JsonNode conc = JSON.readTree(a.concurrent), base = JSON.readTree(a.baseline);
        // Only the old version's traffic in the minutes the canary served (31..44: the old spans of
        // minute 30 were processed before the first canary span), never after the rollback.
        assertEquals(14 * 14, conc.get("count").asLong());
        assertEquals(600, base.get("count").asLong(), "kept separately");
        assertEquals(90, JSON.readTree(a.candidate).get("count").asLong());
    }

    @Test
    void aDeploymentFollowedBySilenceStillGetsItsVerdict() throws Exception {
        Sim sim = new Sim(harness());
        // v1 for 30 minutes, then 4 minutes of a canary whose p50 is 4x slower, then nothing.
        sim.run(0, 34, (m, out) -> {
            if (m < 30) {
                steady(out, "1.4.2", m);
            } else {
                add(out, "1.4.2", "/a", m, 20, 20, 0, 0, 0);
                add(out, "1.5.0", "/a", m, 20, 80, 0, 0, 0);
            }
        });
        assertTrue(sim.out().stream().noneMatch(u -> u.verdictAt > 0), "no checkpoint yet");
        sim.run(34, 44, (m, out) -> { }); // silence: only processing time moves
        DeploymentUpdate u = sim.last();
        assertEquals(T0 + 35 * MIN, u.verdictAt, "the 5 minute checkpoint, judged without event time");
        assertEquals(Verdicts.REGRESSION, u.verdict);
        assertEquals(Verdicts.CONCURRENT, u.comparison);
    }

    @Test
    void lowTrafficIsInconclusive() throws Exception {
        Sim sim = new Sim(harness());
        sim.run(0, 64, (m, out) -> {
            String v = m < 30 ? "1.4.2" : "1.5.0";
            add(out, v, "/a", m, 5, 40, 0, 0, 0);
        });
        DeploymentUpdate u = sim.last();
        // 25 requests of the new version at 5 min: too few; 75 at 15 min and 150 at 30 min: judged.
        assertEquals(Verdicts.NEUTRAL, u.verdict);
        DeploymentUpdate at5 = sim.out().stream().filter(x -> x.verdictAt == T0 + 35 * MIN).findFirst().orElseThrow();
        assertEquals(Verdicts.INCONCLUSIVE, at5.verdict);
        assertTrue(ops(at5).get("GET /a").reasons.get(0).startsWith("too few requests"));
    }

    @Test
    void aFreshStateDoesNotTakeAMixedFleetForADeployment() throws Exception {
        Sim sim = new Sim(harness());
        sim.run(0, 10, (m, out) -> {
            add(out, "1.4.2", "/a", m, 10, 40, 0, 0, 0);
            add(out, "1.5.0", "/a", m, 10, 40, 0, 0, 0);
        });
        assertTrue(sim.out().isEmpty());
    }

    @Test
    void aNewerVersionSupersedesTheTrackedOne() throws Exception {
        Sim sim = new Sim(harness());
        sim.run(0, 42, (m, out) -> steady(out, m < 30 ? "1.4.2" : m < 40 ? "1.5.0" : "1.6.0", m));
        List<DeploymentUpdate> all = sim.out();
        DeploymentUpdate closed = all.stream().filter(u -> u.version.equals("1.5.0")).reduce((x, y) -> y).orElseThrow();
        assertEquals(DeployTracker.COMPLETED, closed.status);
        assertEquals(Verdicts.NEUTRAL, closed.verdict, "closed with the data it had");
        assertTrue(JSON.readTree(closed.summary).get("final").asBoolean());
        DeploymentUpdate next = sim.last();
        assertEquals("1.6.0", next.version);
        assertEquals("1.5.0", next.previousVersion);
    }

    @Test
    void lateSpansAreDroppedAndTenantsNeverShareState() throws Exception {
        var h = harness();
        Sim sim = new Sim(h);
        sim.run(0, 35, (m, out) -> {
            steady(out, m < 30 ? "1.4.2" : "1.5.0", m);
            // Same service name and versions in another tenant, without a deployment.
            out.add(span("t2", "checkout", "1.4.2", "/a", T0 + m * MIN, 40, false));
            // A span 20 minutes late: outside the lateness, ignored.
            if (m == 33) out.add(span("t1", "checkout", "9.9.9", "/a", T0 + 13 * MIN, 40, false));
        });
        for (DeploymentUpdate u : sim.out()) {
            assertEquals("t1", u.tenant);
            assertEquals("1.5.0", u.version, "the late 9.9.9 span did not start a deployment");
        }
    }

    @Test
    void stateSurvivesASnapshotAndRestore() throws Exception {
        Sim straight = new Sim(harness());
        fullRolloutTail(straight, 0, 64);

        var h = harness();
        Sim sim = new Sim(h);
        fullRolloutTail(sim, 0, 40);
        OperatorSubtaskState snap = h.snapshot(1L, sim.proc);
        h.close();
        var h2 = new KeyedOneInputStreamOperatorTestHarness<>(new KeyedProcessOperator<>(new DeployTracker()),
                (KeySelector<SpanRecord, String>) SpanRecord::serviceKey, Types.STRING);
        h2.setup();
        h2.initializeState(snap);
        h2.open();
        Sim resumed = new Sim(h2);
        resumed.proc = sim.proc;
        h2.setProcessingTime(resumed.proc);
        fullRolloutTail(resumed, 40, 64);

        DeploymentUpdate a = straight.last(), b = resumed.last();
        assertEquals(a.verdict, b.verdict);
        assertEquals(a.status, b.status);
        assertEquals(a.verdictAt, b.verdictAt);
        assertEquals(a.summary, b.summary);
        for (var e : ops(a).entrySet()) {
            var o = ops(b).get(e.getKey());
            assertEquals(e.getValue().candidate, o.candidate);
            assertEquals(e.getValue().baseline, o.baseline);
            assertEquals(e.getValue().reasons, o.reasons);
        }
    }

    @Test
    void versionsAreBoundedWithoutDroppingTheTrackedOnes() {
        ServiceMeta m = new ServiceMeta();
        m.deployment = new ServiceMeta.Deployment();
        m.deployment.version = "v1";
        m.deployment.previous = "v0";
        m.versions.put("v0", 0L);
        m.versions.put("v1", 1L);
        for (int i = 0; i < 30; i++) m.versions.put("x" + i, 100L + i);
        DeployTracker.evictVersions(m, "x29");
        assertEquals(DeployTracker.MAX_VERSIONS, m.versions.size());
        assertTrue(m.versions.containsKey("v0") && m.versions.containsKey("v1") && m.versions.containsKey("x29"));
        assertFalse(m.versions.containsKey("x0"));
    }

    @Test
    void minutesSinceTheStart() {
        assertEquals(0, DeployTracker.minuteSince(100, 200), "a new-version span slightly before the start counts in minute 0");
        assertEquals(4, DeployTracker.minuteSince(200 + 5 * MIN - 1, 200));
        assertEquals(5, DeployTracker.minuteSince(200 + 5 * MIN, 200));
        assertEquals(29, DeployTracker.minuteSince(200 + 30 * MIN - 1, 200));
        assertEquals(-1, DeployTracker.minuteSince(200 + 30 * MIN, 200));
    }
}
