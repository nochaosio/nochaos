package io.nochaos.oop.stream.deploy;

import static org.junit.jupiter.api.Assertions.*;

import java.util.List;
import org.junit.jupiter.api.Test;

class VerdictsTest {
    static OpStats stats(int n, int errors, double ms) {
        OpStats s = new OpStats();
        for (int i = 0; i < n; i++) s.add(ms, i < errors);
        return s;
    }

    /** n spans: the first `slow` at slowMs, the rest at ms. */
    static OpStats tail(int n, int slow, double ms, double slowMs) {
        OpStats s = new OpStats();
        for (int i = 0; i < n; i++) s.add(i < slow ? slowMs : ms, false);
        return s;
    }

    @Test
    void zOfTheTwoProportionTest() {
        // 4/200 vs 24/200: pooled 0.07, se 0.02551, z 3.919 (research desk check).
        assertEquals(3.919, Verdicts.z(stats(200, 4, 100), stats(200, 24, 100)), 0.001);
        assertEquals(0, Verdicts.z(new OpStats(), stats(10, 1, 1)));
        assertEquals(0, Verdicts.z(stats(100, 0, 1), stats(100, 0, 1)), "no errors anywhere: se 0");
    }

    @Test
    void errorRegressionNeedsSignificanceAndOnePoint() {
        var r = Verdicts.judge(stats(1000, 5, 40), new OpStats(), stats(1000, 60, 40));
        assertEquals(Verdicts.REGRESSION, r.verdict());
        assertEquals(Verdicts.BASELINE, r.comparison());
        assertTrue(r.reasons().get(0).startsWith("error rate +5.50 pp"), r.reasons().toString());
        // Significant but under one point: neutral.
        var small = Verdicts.judge(stats(200_000, 200, 40), new OpStats(), stats(200_000, 400, 40));
        assertTrue(Verdicts.z(stats(200_000, 200, 40), stats(200_000, 400, 40)) > 2.58);
        assertEquals(Verdicts.NEUTRAL, small.verdict());
    }

    @Test
    void uncertainErrorRiseIsInconclusiveNotNeutral() {
        // 0/80 vs 4/80: +5 pp but z about 2.03, between 1.96 and 2.58.
        var r = Verdicts.judge(stats(80, 0, 40), new OpStats(), stats(80, 4, 40));
        assertEquals(Verdicts.INCONCLUSIVE, r.verdict());
        assertTrue(r.uncertain());
        assertTrue(r.reasons().get(0).endsWith("not significant yet"));
    }

    @Test
    void tailOnlyLatencyRegressionIsARegression() {
        // Same median, 10% of requests ten times slower: p95 up, p50 unchanged.
        var r = Verdicts.judge(stats(500, 0, 40), new OpStats(), tail(500, 50, 40, 400));
        assertEquals(Verdicts.REGRESSION, r.verdict());
        assertEquals(1, r.reasons().size());
        assertTrue(r.reasons().get(0).startsWith("p95 latency +"), r.reasons().toString());
    }

    @Test
    void latencyChangeNeedsTwentyPercentAndTenMilliseconds() {
        // 3 ms -> 8 ms is +166% but only 5 ms: neutral.
        assertEquals(Verdicts.NEUTRAL, Verdicts.judge(stats(500, 0, 3), new OpStats(), stats(500, 0, 8)).verdict());
        // 150 ms -> 400 ms (different histogram buckets) both ways.
        var up = Verdicts.judge(stats(500, 0, 150), new OpStats(), stats(500, 0, 400));
        assertEquals(Verdicts.REGRESSION, up.verdict());
        var down = Verdicts.judge(stats(500, 0, 400), new OpStats(), stats(500, 0, 150));
        assertEquals(Verdicts.IMPROVEMENT, down.verdict());
    }

    @Test
    void tooFewRequestsIsInconclusive() {
        var r = Verdicts.judge(stats(1000, 0, 40), new OpStats(), stats(49, 40, 900));
        assertEquals(Verdicts.INCONCLUSIVE, r.verdict());
        assertEquals(Verdicts.NONE, r.comparison());
        assertFalse(r.uncertain());
        assertTrue(r.reasons().get(0).startsWith("too few requests"));
        assertEquals(Verdicts.NONE, Verdicts.chooseComparison(stats(10, 0, 1), stats(10, 0, 1), stats(100, 0, 1)));
    }

    @Test
    void concurrentIsPreferredAndNeverMixedWithBaseline() {
        // Baseline was slow (another load), concurrent matches the candidate: neutral against concurrent.
        var r = Verdicts.judge(stats(1000, 0, 400), stats(100, 0, 40), stats(100, 0, 40));
        assertEquals(Verdicts.CONCURRENT, r.comparison());
        assertEquals(Verdicts.NEUTRAL, r.verdict());
        // Too little concurrent traffic: baseline.
        assertEquals(Verdicts.BASELINE, Verdicts.chooseComparison(stats(100, 0, 1), stats(49, 0, 1), stats(100, 0, 1)));
    }

    @Test
    void deploymentVerdictTakesTheMostSevereOperation() {
        var reg = new Verdicts.Result(Verdicts.REGRESSION, Verdicts.CONCURRENT, List.of(), false);
        var imp = new Verdicts.Result(Verdicts.IMPROVEMENT, Verdicts.BASELINE, List.of(), false);
        var neu = new Verdicts.Result(Verdicts.NEUTRAL, Verdicts.BASELINE, List.of(), false);
        var few = new Verdicts.Result(Verdicts.INCONCLUSIVE, Verdicts.NONE, List.of(), false);
        var unc = new Verdicts.Result(Verdicts.INCONCLUSIVE, Verdicts.BASELINE, List.of(), true);
        assertEquals(Verdicts.REGRESSION, Verdicts.combine(List.of(imp, reg, neu)));
        assertEquals(Verdicts.IMPROVEMENT, Verdicts.combine(List.of(neu, imp, unc)));
        assertEquals(Verdicts.INCONCLUSIVE, Verdicts.combine(List.of(neu, unc)));
        assertEquals(Verdicts.NEUTRAL, Verdicts.combine(List.of(few, neu)));
        assertEquals(Verdicts.INCONCLUSIVE, Verdicts.combine(List.of(few)));
        assertEquals(Verdicts.INCONCLUSIVE, Verdicts.combine(List.of()));
        assertEquals(Verdicts.BASELINE, Verdicts.dominantComparison(List.of(reg, imp, neu)));
        assertEquals(Verdicts.CONCURRENT, Verdicts.dominantComparison(List.of(reg, imp)));
        assertEquals(Verdicts.NONE, Verdicts.dominantComparison(List.of(few)));
    }

    @Test
    void statsJsonShape() {
        var j = stats(100, 2, 40).toJson();
        assertEquals(100L, j.get("count"));
        assertEquals(2L, j.get("errors"));
        assertEquals(0.02, (double) j.get("error_rate"), 1e-9);
        assertTrue(j.containsKey("p50_ms") && j.containsKey("p95_ms"));
        assertEquals(12, ((long[]) j.get("hist")).length);
    }
}
