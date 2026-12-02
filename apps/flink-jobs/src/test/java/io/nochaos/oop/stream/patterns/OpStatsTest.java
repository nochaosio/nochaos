package io.nochaos.oop.stream.patterns;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.List;
import org.junit.jupiter.api.Test;

class OpStatsTest {
    @Test
    void retriedRequestsAreFailedSiblingAttempts() {
        OpStats o = new OpStats("POST /charge");
        o.calls = 9;
        o.addParent(1, 0, "a");      // one attempt
        o.addParent(3, 2, "b");      // two failures then a success: retried
        o.addParent(3, 0, "c");      // fan-out of three successful calls: not a retry
        o.addParent(2, 2, "d");      // failed twice: retried
        assertEquals(4, o.parents);
        assertEquals(2, o.retriedParents);
        assertEquals(3, o.retryCalls);
        assertArrayEquals(new long[] {1, 1, 2, 0, 0, 0}, o.attempts);
        assertEquals(List.of("b", "d"), o.retryTraces);
        assertEquals(3 / 9.0, o.retryRatio(), 1e-9);
        assertEquals(2.5, o.attemptsPerRetried(), 1e-9);
    }

    @Test
    void attemptBucketsCapAtSixOrMore() {
        assertEquals(0, OpStats.attemptBucket(1));
        assertEquals(5, OpStats.attemptBucket(6));
        assertEquals(5, OpStats.attemptBucket(40));
        assertEquals(0, OpStats.attemptBucket(0));
    }

    @Test
    void explicitResendsWinWhenParentsAreUnknown() {
        OpStats o = new OpStats("GET /x");
        o.calls = 10;
        o.resends = 4;
        assertEquals(0.4, o.retryRatio(), 1e-9);
        assertEquals(0, new OpStats("x").retryRatio());
    }

    @Test
    void samplesAreBounded() {
        OpStats o = new OpStats("x");
        for (int i = 0; i < 20; i++) o.addParent(3, 3, "t" + i);
        assertEquals(5, o.retryTraces.size());
        o.addParent(0, 0, "ignored");
        assertEquals(20, o.parents);
    }
}
