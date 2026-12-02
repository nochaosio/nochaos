package io.nochaos.oop.stream.deploy;

import io.nochaos.oop.stream.common.LatencyHistogram;
import java.util.LinkedHashMap;
import java.util.Map;

/** Requests, errors and latency of one operation (or one service) on one side of a comparison. A Flink POJO. */
public class OpStats {
    public long count;
    public long errors;
    public LatencyHistogram hist = new LatencyHistogram();

    public OpStats() {}

    public void add(double durationMs, boolean error) {
        count++;
        if (error) errors++;
        hist.add(durationMs);
    }

    public OpStats merge(OpStats o) {
        if (o == null) return this;
        count += o.count;
        errors += o.errors;
        hist.merge(o.hist);
        return this;
    }

    public double errorRate() { return count == 0 ? 0 : (double) errors / count; }

    public double p50() { return hist.quantile(0.5); }

    public double p95() { return hist.quantile(0.95); }

    /** JSON shape stored in deployment_operations and deployments.summary: {count, errors, error_rate, p50_ms, p95_ms, hist}. */
    public Map<String, Object> toJson() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("count", count);
        m.put("errors", errors);
        m.put("error_rate", round(errorRate(), 6));
        m.put("p50_ms", round(p50(), 3));
        m.put("p95_ms", round(p95(), 3));
        m.put("hist", hist.counts.clone());
        return m;
    }

    static double round(double v, int digits) {
        if (!Double.isFinite(v)) return 0;
        double f = Math.pow(10, digits);
        return Math.round(v * f) / f;
    }
}
