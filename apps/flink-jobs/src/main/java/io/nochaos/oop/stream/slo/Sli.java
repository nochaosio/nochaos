package io.nochaos.oop.stream.slo;

import io.nochaos.oop.stream.common.SpanRecord;

/**
 * What counts as an SLI event and whether it is bad. Pure functions, shared by
 * the operators and the tests.
 *
 * <p>The SLI population is the entry points of a service: SERVER spans (a
 * request it answered) and CONSUMER spans (a message it processed). Client
 * spans would count the same request twice (once per caller) and internal
 * spans are implementation detail. Requests that never reached the service
 * (refused by a load balancer) and spans dropped by head sampling are not in
 * the population, so with sampling the counts are a sample of the traffic:
 * ratios stay unbiased only when sampling does not depend on the outcome.
 */
public final class Sli {
    private Sli() {}

    /** Operation of the all-operations row of a service. */
    public static final String ALL = "*";
    /** Operation (and service) that collects what exceeds the cardinality bounds. */
    public static final String OTHER = "__other__";

    public static final long MINUTE_MS = 60_000L;

    /** True for the spans that make the SLI population (entry points of a service). */
    public static boolean isIndicator(SpanRecord s) {
        return s != null && !s.tenant.isEmpty() && (s.kind == SpanRecord.KIND_SERVER || s.kind == SpanRecord.KIND_CONSUMER);
    }

    /**
     * A bad event for availability: status ERROR, or for a server an HTTP
     * 5xx (http.response.status_code), which some instrumentations do not mark
     * as ERROR. 4xx is the caller's fault and stays good, as the semantic
     * conventions say for server spans.
     */
    public static boolean isBad(SpanRecord s) {
        return s.error || (s.kind == SpanRecord.KIND_SERVER && s.httpStatus >= 500 && s.httpStatus <= 599);
    }

    /** Start of the event-time minute of the span (its start time). */
    public static long minuteOf(long epochMs) {
        return Math.floorDiv(epochMs, MINUTE_MS) * MINUTE_MS;
    }

    /**
     * Operation name as stored: never empty and never one of the reserved
     * names, so a span literally named "*" cannot pose as the service row.
     */
    public static String operation(String op) {
        if (op == null || op.isEmpty()) return "(unnamed)";
        if (op.equals(ALL)) return "(*)";
        return op;
    }

    /** The span as an SLI event, or null when it is not in the population. */
    public static SliEvent event(SpanRecord s) {
        if (!isIndicator(s)) return null;
        SliEvent e = new SliEvent();
        e.tenant = s.tenant;
        e.environment = s.environment;
        e.service = s.service;
        e.operation = operation(s.operation());
        e.minute = minuteOf(s.startMs());
        e.bad = isBad(s);
        e.durationMs = s.durationMs();
        return e;
    }
}
