package io.nochaos.oop.stream.logpatterns;

import java.io.Serializable;

/** Tuning of the log-patterns job; the defaults are what the job runs with. */
public final class Settings implements Serializable {
    public Drain.Config drain = new Drain.Config();
    /** Templates kept per (tenant, environment, service); the least recently seen is evicted. */
    public int maxTemplates = 500;
    /** Evicted template ids remembered, so a template that comes back is not reported as new. */
    public int rememberEvicted = 2000;
    /** Distinct (environment, service) per tenant analyzed; more are dropped and counted. */
    public int maxServicesPerTenant = 500;
    /** A service's first templates are learned, not reported as new, for this long (event time). */
    public long learningMs = 15 * 60_000;
    /** How long a new template stays flagged new. */
    public long newForMs = 24 * 3600_000L;
    /** Minute buckets are kept this long behind the service's newest event; older lines are late. */
    public long latenessMs = 10 * 60_000;
    /** A minute is judged for surges once the service's clock is this far past its end. */
    public long closeAfterMs = 60_000;
    /** Absolute values are flushed to Postgres this often (processing time). */
    public long flushMs = 30_000;
    /** State of a service that has been silent this long is dropped. */
    public long idleStateMs = 7 * 24 * 3600_000L;

    // Surge: a template's share of its service's log volume jumps against its own baseline share.
    /** Minutes a template must have been judged before it can surge. */
    public int surgeWarmupMinutes = 10;
    /** Minimum lines of the template in the minute. */
    public long surgeMinCount = 20;
    /** Share must be at least this many times the baseline share... */
    public double surgeFactor = 3.0;
    /** ...and at least this much above it (absolute share), so 0.1% -> 0.3% is not a surge. */
    public double surgeMinDelta = 0.05;
    /** The episode ends when the share is back under this many times the baseline. */
    public double surgeEndFactor = 1.5;
    /** Exponential weight of the baseline share after the first 1/alpha minutes. */
    public double baselineAlpha = 0.05;
    /** Zero minutes counted for the baselines across a gap, at most. */
    public int maxGapMinutes = 60;

    /** Example kept per template, in characters (masked text only). */
    public int maxExample = 512;
}
