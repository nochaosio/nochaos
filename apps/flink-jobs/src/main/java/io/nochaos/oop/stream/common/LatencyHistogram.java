package io.nochaos.oop.stream.common;

import java.util.Arrays;

/**
 * Fixed-bound latency histogram in milliseconds. The bounds are the ones the
 * spanmetrics connector uses for the RED metrics (dev/config/pipeline.yaml),
 * so every screen agrees on what "under 250 ms" means. Counts are exact; the
 * quantiles are interpolated inside a bucket and therefore approximate.
 * The API reads the same layout from PostgreSQL bigint[] columns
 * (apps/services/internal/api/histogram.go must keep the same bounds).
 */
public class LatencyHistogram {
    /** Upper bounds (inclusive) in ms; the last bucket is everything above the last bound. */
    public static final double[] BOUNDS_MS = {5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000};

    public long[] counts = new long[BOUNDS_MS.length + 1];
    public long count;
    public double sumMs;

    public LatencyHistogram() {}

    public static int bucketOf(double ms) {
        for (int i = 0; i < BOUNDS_MS.length; i++) if (ms <= BOUNDS_MS[i]) return i;
        return BOUNDS_MS.length;
    }

    public void add(double ms) {
        if (!(ms >= 0) || Double.isInfinite(ms)) ms = 0; // NaN or negative: count it, at zero
        counts[bucketOf(ms)]++;
        count++;
        sumMs += ms;
    }

    public void merge(LatencyHistogram o) {
        for (int i = 0; i < counts.length; i++) counts[i] += o.counts[i];
        count += o.count;
        sumMs += o.sumMs;
    }

    public double avgMs() { return count == 0 ? 0 : sumMs / count; }

    /** Requests at or under bound (must be one of {@link #BOUNDS_MS}); -1 when it is not a bound. */
    public long atOrUnder(double boundMs) {
        int b = Arrays.binarySearch(BOUNDS_MS, boundMs);
        if (b < 0) return -1;
        long n = 0;
        for (int i = 0; i <= b; i++) n += counts[i];
        return n;
    }

    /** q in [0,1]; 0 when empty. The open last bucket reports its lower bound. */
    public double quantile(double q) {
        if (count == 0) return 0;
        double rank = Math.max(0, Math.min(1, q)) * count;
        long seen = 0;
        for (int i = 0; i < counts.length; i++) {
            if (counts[i] == 0) continue;
            if (seen + counts[i] >= rank) {
                double lo = i == 0 ? 0 : BOUNDS_MS[i - 1];
                if (i == BOUNDS_MS.length) return lo;
                double hi = BOUNDS_MS[i];
                return lo + (hi - lo) * ((rank - seen) / counts[i]);
            }
            seen += counts[i];
        }
        return BOUNDS_MS[BOUNDS_MS.length - 1];
    }

    public LatencyHistogram copy() {
        LatencyHistogram h = new LatencyHistogram();
        h.counts = counts.clone();
        h.count = count;
        h.sumMs = sumMs;
        return h;
    }

    /** For PostgreSQL bigint[] parameters. */
    public Long[] boxed() {
        Long[] out = new Long[counts.length];
        for (int i = 0; i < counts.length; i++) out[i] = counts[i];
        return out;
    }
}
