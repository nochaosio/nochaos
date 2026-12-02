package io.nochaos.oop.stream.patterns;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

class SeriesTest {
    static final long M = Thresholds.MINUTE_MS;
    static final long SLOT = Thresholds.SLOT_MS;

    @Test
    void spikeNeedsAWarmBaselineAndEnoughErrors() {
        Series s = Series.of("payment", "", true);
        assertFalse(s.observe(0, 100, 1, -1));
        assertFalse(s.observe(M, 100, 60, 0), "no warm baseline yet: no spike");
        assertEquals(1, s.baseSamples, "and the bad minute is not learned as normal");
        for (int i = 2; i <= 3; i++) assertFalse(s.observe(i * M, 100, 1, -1));
        assertFalse(s.observe(4 * M, 100, 4, 0), "4 errors is under the minimum");
        assertFalse(s.observe(5 * M, 10, 9, 0), "10 calls is low traffic");
        assertTrue(s.observe(6 * M, 100, 40, 2));
        assertEquals(6 * M, s.spikeStart);
        assertEquals(6 * M + 2 * SLOT, s.spikeStartMs);
        assertTrue(s.observe(7 * M, 100, 60, 0));
        assertEquals(0.6, s.spikePeak, 1e-9);
        assertEquals(6 * M, s.spikeStart, "a spike keeps its start");
        assertFalse(s.observe(8 * M, 100, 1, -1));
        assertTrue(s.spiking(), "one calm minute does not end it");
        assertFalse(s.observe(9 * M, 100, 1, -1));
        assertFalse(s.spiking());
    }

    @Test
    void steadyErrorsAreTheBaselineNotASpike() {
        Series s = Series.of("payment", "", true);
        for (int i = 0; i < 30; i++) assertFalse(s.observe(i * M, 200, 40, 0), "20% errors every minute is normal for it");
        assertEquals(0.2, s.baseRate, 1e-6);
    }

    @Test
    void historyIsBoundedAndMeanSkipsLaterMinutes() {
        Series s = Series.of("checkout", "", true);
        for (int i = 0; i < 40; i++) s.observe(i * M, i < 39 ? 100 : 10, 0, -1);
        assertEquals(Series.HISTORY_MINUTES, s.history.size());
        assertEquals(100, s.meanCallsBefore(39 * M), 1e-9);
        assertEquals(-1, s.meanCallsBefore(0), 1e-9);
        assertEquals(10, s.at(39 * M).calls);
    }

    /** Feeds n slots of the same shape and returns the last signal. */
    static Series.Signal slots(Series s, long[] t, int n, int calls, int errors) {
        Series.Signal last = Series.Signal.NONE;
        for (int i = 0; i < n; i++) {
            last = s.step(t[0], calls, errors);
            t[0] += SLOT;
        }
        return last;
    }

    @Test
    void burstThenDropThenRecoveryIsABreaker() {
        Series s = Series.of("checkout", "payment", false);
        long[] t = {0};
        assertEquals(Series.Signal.NONE, slots(s, t, 30, 10, 0));
        assertEquals(Series.Signal.BURST, slots(s, t, 3, 10, 8));
        long drop = t[0];
        assertEquals(Series.Signal.BURST, s.step(t[0], 1, 1));
        t[0] += SLOT;
        assertEquals(Series.Signal.OPENED, s.step(t[0], 0, 0));
        t[0] += SLOT;
        assertEquals(drop, s.openStart);
        assertEquals(Series.Signal.OPEN, slots(s, t, 4, 0, 0));
        long back = t[0];
        assertEquals(Series.Signal.RECOVERED, s.step(back, 9, 0));
        assertEquals(back, s.recoveredAt);
        assertEquals(Series.PHASE_NONE, s.phase);
        assertEquals(back - drop, s.openMs(back + 1000));
        assertEquals(24, s.burstErrors, "drop slots are not part of the burst");
        assertEquals(10, s.preBase, 0.01);
    }

    @Test
    void anOutageThatKeepsBeingCalledIsNoBreaker() {
        Series s = Series.of("checkout", "payment", false);
        long[] t = {0};
        slots(s, t, 30, 10, 0);
        for (int i = 0; i < 30; i++) {
            assertNotEquals(Series.Signal.OPENED, s.step(t[0], 10, 9));
            t[0] += SLOT;
        }
        assertEquals(Series.Signal.NONE, s.step(t[0], 10, 0), "errors stopped, calls kept coming: burst over");
    }

    @Test
    void aQuietDependencyCannotShowADrop() {
        Series s = Series.of("cron", "payment", false);
        long[] t = {0};
        slots(s, t, 30, 1, 0);
        slots(s, t, 6, 2, 2);
        for (int i = 0; i < 12; i++) {
            assertNotEquals(Series.Signal.OPENED, s.step(t[0], 0, 0), "1 call per slot is below the low-traffic guard");
            t[0] += SLOT;
        }
    }

    @Test
    void halfOpenProbesKeepTheBreakerOpenAndItExpires() {
        Series s = Series.of("checkout", "payment", false);
        long[] t = {0};
        slots(s, t, 30, 10, 0);
        slots(s, t, 2, 10, 10);
        slots(s, t, 2, 0, 0);
        assertEquals(Series.PHASE_OPEN, s.phase);
        assertEquals(Series.Signal.OPEN, s.step(t[0], 1, 1));
        t[0] += SLOT;
        assertEquals(Series.Signal.OPEN, s.step(t[0], 10, 10), "calls back but still failing: not recovered");
        t[0] += SLOT;
        boolean expired = false;
        for (int i = 0; i < Thresholds.OPEN_MAX_SLOTS && !expired; i++) {
            expired = s.step(t[0], 0, 0) == Series.Signal.EXPIRED;
            t[0] += SLOT;
        }
        assertTrue(expired);
        assertEquals(Series.PHASE_NONE, s.phase);
    }

    @Test
    void aShortBlipIsNotABurstThatCounts() {
        Series s = Series.of("checkout", "payment", false);
        long[] t = {0};
        slots(s, t, 30, 10, 0);
        s.step(t[0], 4, 2);
        t[0] += SLOT;
        assertEquals(Series.Signal.NONE, s.step(t[0], 0, 0), "2 errors are not enough evidence for a drop to mean anything");
        t[0] += SLOT;
        assertEquals(Series.Signal.NONE, s.step(t[0], 0, 0));
    }
}
