package io.nochaos.oop.stream.patterns;

import io.nochaos.oop.stream.common.Keys;
import java.util.ArrayList;
import java.util.List;

/**
 * One occurrence of a failure pattern, from its first minute of evidence to
 * {@link Thresholds#QUIET_MINUTES} minutes without any. Its row in
 * failure_patterns is rewritten with absolute values at every update, so a
 * replay converges. A Flink POJO.
 */
public class Episode {
    public static final String RETRY_STORM = "retry_storm";
    public static final String CIRCUIT_BREAKER = "circuit_breaker";
    public static final String CASCADE = "cascade";

    public static final String CONFIRMED = "confirmed";
    public static final String LIKELY = "likely";
    public static final String SUSPECTED = "suspected";

    public static final int MAX_POINTS = 60;

    /** One minute of the episode. */
    public static class Point {
        public long minute;
        public long calls;
        public long errors;
        public long retries;

        public Point() {}
    }

    public String tenant = "";
    public String environment = "";
    public String id = "";
    public String kind = "";
    public String caller = "";
    public String callee = "";
    public String operation = "";
    public long startMinute;
    public long startedAt;
    /** End of the last minute with evidence (ms). */
    public long lastSeen;
    public long lastSeenMinute;
    /** 0 while active. */
    public long endedAt;
    public String status = "active";
    public String confidence = SUSPECTED;
    public String severity = "medium";
    public String summary = "";
    public List<String> samples = new ArrayList<>();
    public List<Point> points = new ArrayList<>();

    // Retry storm.
    public long[] attempts = new long[OpStats.ATTEMPT_BUCKETS];
    public long calls;
    public long errors;
    public long parents;
    public long retriedParents;
    public long retryCalls;
    public long resends;
    public double peakRetryRatio;
    public double peakAttempts;

    // Circuit breaker.
    public double errorRateBefore;
    public double callsPerMinBefore;
    public double callsPerMinDuring;
    /** Caller's own requests during the drop over its usual rate; -1 when unknown. */
    public double callerTrafficRatio = -1;
    public long burstStartMs;
    public long openStartMs;
    public long recoveredAtMs;
    public long explicitOpenCalls;
    public boolean inferred;

    // Cascade.
    /** Root first, the reporting caller last. */
    public List<Hop> hops = new ArrayList<>();
    public long lagMs;

    public Episode() {}

    public static Episode start(String tenant, String environment, String kind, String caller, String callee,
                                String operation, long startMinute) {
        Episode e = new Episode();
        e.tenant = tenant;
        e.environment = environment;
        e.kind = kind;
        e.caller = caller;
        e.callee = callee;
        e.operation = operation;
        e.startMinute = startMinute;
        e.startedAt = startMinute;
        e.id = id(tenant, environment, kind, caller, callee, operation, startMinute);
        return e;
    }

    public static String id(String tenant, String environment, String kind, String caller, String callee,
                            String operation, long startMinute) {
        return Keys.id(tenant, environment, kind, caller, callee, operation, Long.toString(startMinute));
    }

    /** State key of the open episode of a pattern (one at a time per pattern). */
    public static String key(String kind, String caller, String callee, String operation) {
        return Keys.of(kind, caller, callee, operation);
    }

    public void seen(long minute) {
        if (minute >= lastSeenMinute) {
            lastSeenMinute = minute;
            lastSeen = minute + Thresholds.MINUTE_MS;
        }
    }

    /** Raises the confidence, never lowers it within an episode. */
    public void raise(String c) {
        if (rank(c) > rank(confidence)) confidence = c;
    }

    static int rank(String c) {
        return switch (c) {
            case CONFIRMED -> 3;
            case LIKELY -> 2;
            default -> 1;
        };
    }

    public Point point(long minute) {
        for (Point p : points) if (p.minute == minute) return p;
        Point p = new Point();
        p.minute = minute;
        points.add(p);
        while (points.size() > MAX_POINTS) points.remove(0);
        return p;
    }

    public void sample(List<String> traces) {
        if (traces == null) return;
        for (String t : traces) {
            if (samples.size() >= 5) return;
            if (t != null && !t.isEmpty() && !samples.contains(t)) samples.add(t);
        }
    }

    public void resolve(long at) {
        status = "resolved";
        endedAt = Math.max(startedAt, at);
    }
}
