package io.nochaos.oop.stream.deploy;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Pure verdict rules, shared by every checkpoint of a deployment.
 *
 * <p>Per operation, the candidate (new version) is compared with ONE control:
 * the previous version serving at the same time (concurrent, a canary) when
 * both sides have enough requests, else the previous version in the 30
 * minutes before the deploy (baseline). Historical and concurrent traffic are
 * never mixed, so a canary is compared with a matched cohort.
 *
 * <ul>
 *   <li>Too few requests on either side ({@link #MIN_SAMPLES}): inconclusive.</li>
 *   <li>Errors: two-proportion z-test, |z| >= 2.58 (two sided, about 1%) AND an
 *       absolute change of at least one percentage point.</li>
 *   <li>Latency: p50 and p95 are judged independently, so a tail-only
 *       regression is a regression: relative change >= 20% AND absolute
 *       change >= 10 ms.</li>
 *   <li>An error rise of a point or more with 1.96 <= z < 2.58 is reported as
 *       inconclusive ("uncertain") rather than neutral.</li>
 * </ul>
 * An operation with any regression is a regression; else any improvement is an
 * improvement; else neutral. The deployment takes the most severe operation:
 * regression, then improvement, then uncertain inconclusive, then neutral,
 * then inconclusive for lack of samples. Regression wins over improvement on
 * purpose: one operation getting worse matters more than another getting
 * better.
 */
public final class Verdicts {
    private Verdicts() {}

    public static final String REGRESSION = "regression";
    public static final String IMPROVEMENT = "improvement";
    public static final String NEUTRAL = "neutral";
    public static final String INCONCLUSIVE = "inconclusive";
    /** Before the first checkpoint (5 minutes). */
    public static final String PENDING = "pending";

    public static final String CONCURRENT = "concurrent";
    public static final String BASELINE = "baseline";
    public static final String NONE = "none";

    public static final long MIN_SAMPLES = 50;
    public static final double Z_CRITICAL = 2.58;
    public static final double Z_UNCERTAIN = 1.96;
    public static final double MIN_ERROR_DELTA = 0.01;
    public static final double MIN_LATENCY_CHANGE = 0.20;
    public static final double MIN_LATENCY_DELTA_MS = 10;

    /** Outcome for one operation. */
    public record Result(String verdict, String comparison, List<String> reasons, boolean uncertain) {}

    /** Two-proportion z of candidate minus control; 0 when undefined. */
    public static double z(OpStats control, OpStats candidate) {
        if (control.count == 0 || candidate.count == 0) return 0;
        double p = (double) (control.errors + candidate.errors) / (control.count + candidate.count);
        double se = Math.sqrt(p * (1 - p) * (1.0 / control.count + 1.0 / candidate.count));
        return se == 0 ? 0 : (candidate.errorRate() - control.errorRate()) / se;
    }

    /** Which control to use: concurrent when both sides have enough requests, else baseline, else none. */
    public static String chooseComparison(OpStats baseline, OpStats concurrent, OpStats candidate) {
        if (candidate.count < MIN_SAMPLES) return NONE;
        if (concurrent.count >= MIN_SAMPLES) return CONCURRENT;
        if (baseline.count >= MIN_SAMPLES) return BASELINE;
        return NONE;
    }

    public static Result judge(OpStats baseline, OpStats concurrent, OpStats candidate) {
        String cmp = chooseComparison(baseline, concurrent, candidate);
        List<String> reasons = new ArrayList<>();
        if (cmp.equals(NONE)) {
            long control = Math.max(baseline.count, concurrent.count);
            reasons.add(String.format(Locale.ROOT, "too few requests (new %d, previous %d; need %d each)", candidate.count, control, MIN_SAMPLES));
            return new Result(INCONCLUSIVE, NONE, reasons, false);
        }
        OpStats control = cmp.equals(CONCURRENT) ? concurrent : baseline;
        boolean regression = false, improvement = false, uncertain = false;

        double zz = z(control, candidate);
        double dErr = candidate.errorRate() - control.errorRate();
        String errText = String.format(Locale.ROOT, "error rate %s (%.2f%% -> %.2f%%, z=%.2f)",
                signedPoints(dErr), control.errorRate() * 100, candidate.errorRate() * 100, zz);
        if (zz >= Z_CRITICAL && dErr >= MIN_ERROR_DELTA) {
            regression = true;
            reasons.add(errText);
        } else if (zz <= -Z_CRITICAL && dErr <= -MIN_ERROR_DELTA) {
            improvement = true;
            reasons.add(errText);
        } else if (zz >= Z_UNCERTAIN && dErr >= MIN_ERROR_DELTA) {
            uncertain = true;
            reasons.add(errText + " not significant yet");
        }

        for (String q : new String[] {"p50", "p95"}) {
            double c = q.equals("p50") ? control.p50() : control.p95();
            double n = q.equals("p50") ? candidate.p50() : candidate.p95();
            double delta = n - c;
            double rel = c > 0 ? delta / c : (delta > 0 ? Double.POSITIVE_INFINITY : 0);
            String text = String.format(Locale.ROOT, "%s latency %s (%.1f ms -> %.1f ms)", q, signedPercent(rel), c, n);
            if (rel >= MIN_LATENCY_CHANGE && delta >= MIN_LATENCY_DELTA_MS) {
                regression = true;
                reasons.add(text);
            } else if (rel <= -MIN_LATENCY_CHANGE && delta <= -MIN_LATENCY_DELTA_MS) {
                improvement = true;
                reasons.add(text);
            }
        }
        String verdict = regression ? REGRESSION : improvement ? IMPROVEMENT : uncertain ? INCONCLUSIVE : NEUTRAL;
        return new Result(verdict, cmp, reasons, uncertain);
    }

    /** Severity used to order operations and to combine them into the deployment verdict (higher is worse). */
    public static int severity(String verdict, boolean uncertain) {
        return switch (verdict) {
            case REGRESSION -> 4;
            case IMPROVEMENT -> 3;
            case INCONCLUSIVE -> uncertain ? 2 : 0;
            case NEUTRAL -> 1;
            default -> -1;
        };
    }

    /** Deployment verdict from its operations' results; inconclusive when there is none. */
    public static String combine(List<Result> results) {
        int best = -1;
        String verdict = INCONCLUSIVE;
        for (Result r : results) {
            int s = severity(r.verdict(), r.uncertain());
            if (s > best) {
                best = s;
                verdict = r.verdict();
            }
        }
        return verdict;
    }

    /** The control most judged operations used (ties go to concurrent); none when no operation was judged. */
    public static String dominantComparison(List<Result> results) {
        int conc = 0, base = 0;
        for (Result r : results) {
            if (r.comparison().equals(CONCURRENT)) conc++;
            else if (r.comparison().equals(BASELINE)) base++;
        }
        if (conc == 0 && base == 0) return NONE;
        return conc >= base ? CONCURRENT : BASELINE;
    }

    static String signedPercent(double rel) {
        if (Double.isInfinite(rel)) return "up";
        return String.format(Locale.ROOT, "%+.0f%%", rel * 100);
    }

    static String signedPoints(double d) {
        return String.format(Locale.ROOT, "%+.2f pp", d * 100);
    }
}
