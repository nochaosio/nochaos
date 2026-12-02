package io.nochaos.oop.stream.patterns;

/**
 * Detection settings. They are deliberately conservative: a pattern is a
 * claim about the system, so a false one costs more than a late one. The
 * low-traffic guards ({@link #MIN_CALLS}, {@link #MIN_SLOT_BASELINE}) stop
 * a handful of calls from looking like a storm, a breaker or a spike.
 */
public final class Thresholds {
    private Thresholds() {}

    public static final long MINUTE_MS = 60_000L;
    public static final long SLOT_MS = 10_000L;
    public static final int SLOTS = (int) (MINUTE_MS / SLOT_MS);

    /** Calls a minute below which a series is too quiet to judge (low-traffic guard). */
    public static final int MIN_CALLS = 20;
    /** Errors a minute below which no error rate is called a spike. */
    public static final int MIN_ERRORS = 5;

    // Retry storm, per (caller, callee, operation) and minute.
    /** Attempts under one parent span that make it a retried request (any retry policy: 1 retry or 10). */
    public static final int STORM_MIN_ATTEMPTS = 2;
    /** Retried requests in the minute. */
    public static final int STORM_MIN_RETRIED_PARENTS = 10;
    /** Share of the calls that are retries (attempts beyond the first). */
    public static final double STORM_MIN_RETRY_RATIO = 0.2;

    // Circuit breaker, per (caller, callee), in 10 s slots.
    /** Error rate of a slot that belongs to an error burst. */
    public static final double BURST_ERROR_RATE = 0.5;
    /** Errors a burst needs before a drop of calls after it means anything. */
    public static final int BURST_MIN_ERRORS = 5;
    /** Usual calls per slot below which a drop cannot be told from the normal pace (3 = 18 calls a minute). */
    public static final double MIN_SLOT_BASELINE = 3.0;
    /** A slot is a drop when its calls are at most this share of the usual calls per slot. */
    public static final double DROP_RATIO = 0.2;
    /** Consecutive drop slots that make a suspected open breaker (20 s). */
    public static final int DROP_MIN_SLOTS = 2;
    /** Calls back to this share of the usual rate, mostly succeeding, close the breaker. */
    public static final double RECOVERY_RATIO = 0.5;
    /** An "open" breaker that never recovers is given up after this many slots (15 min). */
    public static final int OPEN_MAX_SLOTS = 90;
    /** Caller's own traffic at this share of its usual rate means it kept serving while it stopped calling. */
    public static final double CALLER_CONTINUES_RATIO = 0.5;

    // Error spikes (cascade), per series and minute.
    /** Healthy minutes of baseline before a series can spike. */
    public static final int SPIKE_WARMUP_MINUTES = 3;
    public static final double SPIKE_MIN_RATE = 0.1;
    public static final double SPIKE_BASELINE_FACTOR = 3.0;
    public static final double SPIKE_BASELINE_MARGIN = 0.05;
    /** Non-spiking minutes that end a spike. */
    public static final int SPIKE_CALM_MINUTES = 2;
    /** The caller's spike must start within this time after its callee's. */
    public static final long CASCADE_WINDOW_MS = 2 * MINUTE_MS;
    /** Hops of a cascade chain followed below the callee. */
    public static final int CASCADE_MAX_HOPS = 3;

    // Episodes.
    /** Minutes without evidence that resolve an episode. */
    public static final int QUIET_MINUTES = 3;

    /** True when rate is a spike over baseline. */
    public static boolean isSpike(long calls, long errors, double rate, double baseline) {
        return calls >= MIN_CALLS && errors >= MIN_ERRORS
                && rate >= Math.max(SPIKE_MIN_RATE, SPIKE_BASELINE_FACTOR * baseline + SPIKE_BASELINE_MARGIN);
    }

    public static long minuteOf(long ms) {
        return ms - Math.floorMod(ms, MINUTE_MS);
    }
}
