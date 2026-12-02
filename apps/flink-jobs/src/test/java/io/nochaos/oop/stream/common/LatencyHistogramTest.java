package io.nochaos.oop.stream.common;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;

class LatencyHistogramTest {
    @Test
    void bucketsAreInclusiveUpperBounds() {
        assertEquals(0, LatencyHistogram.bucketOf(0));
        assertEquals(0, LatencyHistogram.bucketOf(5));
        assertEquals(1, LatencyHistogram.bucketOf(5.01));
        assertEquals(LatencyHistogram.BOUNDS_MS.length, LatencyHistogram.bucketOf(10_001));
    }

    @Test
    void countsAndThresholds() {
        LatencyHistogram h = new LatencyHistogram();
        for (int i = 0; i < 90; i++) h.add(20);
        for (int i = 0; i < 10; i++) h.add(400);
        assertEquals(100, h.count);
        assertEquals(90, h.atOrUnder(25));
        assertEquals(100, h.atOrUnder(500));
        assertEquals(-1, h.atOrUnder(30));
        assertEquals(58.0, h.avgMs(), 1e-9);
        double p50 = h.quantile(0.5);
        assertTrue(p50 > 10 && p50 <= 25, "p50 " + p50);
        double p95 = h.quantile(0.95);
        assertTrue(p95 > 250 && p95 <= 500, "p95 " + p95);
    }

    @Test
    void badInputIsCountedNotFatal() {
        LatencyHistogram h = new LatencyHistogram();
        h.add(Double.NaN);
        h.add(-3);
        h.add(Double.POSITIVE_INFINITY);
        assertEquals(3, h.count);
        assertEquals(3, h.counts[0]);
        assertEquals(0, new LatencyHistogram().quantile(0.99));
    }

    @Test
    void mergeAndCopyAreIndependent() {
        LatencyHistogram a = new LatencyHistogram();
        a.add(1);
        LatencyHistogram b = a.copy();
        b.add(20_000);
        a.merge(b);
        assertEquals(3, a.count);
        assertEquals(2, b.count);
        assertEquals(10_000, a.quantile(1.0));
    }
}
