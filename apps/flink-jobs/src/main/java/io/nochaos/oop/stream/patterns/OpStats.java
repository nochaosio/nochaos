package io.nochaos.oop.stream.patterns;

import java.util.ArrayList;
import java.util.List;

/** One operation of a caller -> callee edge in one minute, with its retry shape. A Flink POJO. */
public class OpStats {
    /** Attempt buckets: 1, 2, 3, 4, 5 and 6 or more attempts under one parent span. */
    public static final int ATTEMPT_BUCKETS = 6;

    public String operation = "";
    public long calls;
    public long errors;
    /** Distinct parent spans that called this operation. */
    public long parents;
    /** Parents with at least {@link Thresholds#STORM_MIN_ATTEMPTS} attempts, all but at most the last failing. */
    public long retriedParents;
    /** Attempts beyond the first, under retried parents. */
    public long retryCalls;
    /** Calls that carried http.request.resend_count >= 1 (explicit retries). */
    public long resends;
    public long[] attempts = new long[ATTEMPT_BUCKETS];
    /** Up to 5 trace ids of retried requests. */
    public List<String> retryTraces = new ArrayList<>();

    public OpStats() {}

    public OpStats(String operation) {
        this.operation = operation;
    }

    public static int attemptBucket(int attempts) {
        return Math.max(0, Math.min(ATTEMPT_BUCKETS, attempts) - 1);
    }

    /** Folds one finished parent (all its attempts in this operation) into the stats. */
    public void addParent(int attemptCount, int failures, String traceId) {
        if (attemptCount <= 0) return;
        parents++;
        attempts[attemptBucket(attemptCount)]++;
        if (attemptCount >= Thresholds.STORM_MIN_ATTEMPTS && failures >= attemptCount - 1) {
            retriedParents++;
            retryCalls += attemptCount - 1;
            if (retryTraces.size() < 5 && traceId != null && !traceId.isEmpty() && !retryTraces.contains(traceId)) {
                retryTraces.add(traceId);
            }
        }
    }

    /** Retries as a share of calls: explicit resends when the client reports them, else inferred retries. */
    public double retryRatio() {
        return calls == 0 ? 0 : Math.min(1.0, Math.max(retryCalls, resends) / (double) calls);
    }

    /** Mean attempts of a retried request. */
    public double attemptsPerRetried() {
        return retriedParents == 0 ? 0 : (retriedParents + retryCalls) / (double) retriedParents;
    }

    public double errorRate() {
        return calls == 0 ? 0 : errors / (double) calls;
    }
}
