package io.nochaos.oop.stream.patterns;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Turns an episode into what people read: a plain-language summary, a
 * severity, and the evidence (JSON) the label rests on. Field names are
 * snake_case like the rest of the API.
 */
public final class Evidence {
    private Evidence() {}

    private static final ObjectMapper JSON = new ObjectMapper();

    /** Refreshes summary and severity from the episode's numbers. */
    public static void describe(Episode e) {
        e.summary = summary(e);
        e.severity = severity(e);
    }

    public static String summary(Episode e) {
        return switch (e.kind) {
            case Episode.RETRY_STORM -> String.format(Locale.ROOT,
                    "%s retried %s %s %.1f× per request; %d%% of calls were retries (%d retried requests)",
                    e.caller, e.callee, e.operation, e.peakAttempts, pct(e.peakRetryRatio), e.retriedParents);
            case Episode.CIRCUIT_BREAKER -> breakerSummary(e);
            case Episode.CASCADE -> cascadeSummary(e);
            default -> "";
        };
    }

    private static String breakerSummary(Episode e) {
        if (e.explicitOpenCalls > 0 && !e.inferred) {
            return String.format(Locale.ROOT,
                    "%s's circuit breaker to %s reported open on %d calls (span attribute)",
                    e.caller, e.callee, e.explicitOpenCalls);
        }
        StringBuilder sb = new StringBuilder(String.format(Locale.ROOT,
                "%s stopped calling %s after %d%% of calls failed: calls fell %d%% for %s",
                e.caller, e.callee, pct(e.errorRateBefore), pct(drop(e)), duration(openMs(e))));
        if (e.callerTrafficRatio >= Thresholds.CALLER_CONTINUES_RATIO) {
            sb.append(" while ").append(e.caller).append(" kept serving requests");
        }
        sb.append(e.recoveredAtMs > 0 ? "; calls resumed and succeeded" : "; no recovery seen yet");
        return sb.toString();
    }

    private static String cascadeSummary(Episode e) {
        if (e.hops.isEmpty()) return e.callee + " errors spread to " + e.caller;
        Hop root = e.hops.get(0);
        StringBuilder sb = new StringBuilder(String.format(Locale.ROOT, "Errors in %s (%d%% vs %d%% before) spread to ",
                root.service, pct(root.errorRate), pct(root.baselineRate)));
        for (int i = 1; i < e.hops.size(); i++) {
            Hop h = e.hops.get(i);
            if (i > 1) sb.append(i == e.hops.size() - 1 ? ", then " : ", ");
            sb.append(String.format(Locale.ROOT, "%s (%d%%)", h.service, pct(h.errorRate)));
        }
        Hop top = e.hops.get(e.hops.size() - 1);
        sb.append(" within ").append(duration(Math.max(0, top.startedAt - root.startedAt)));
        return sb.toString();
    }

    public static String severity(Episode e) {
        return switch (e.kind) {
            case Episode.RETRY_STORM -> e.peakRetryRatio >= 0.4 || e.retriedParents >= 100 ? "high" : "medium";
            case Episode.CIRCUIT_BREAKER -> e.explicitOpenCalls > 0 || (e.recoveredAtMs == 0 && openMs(e) >= 2 * Thresholds.MINUTE_MS) ? "high" : "medium";
            case Episode.CASCADE -> e.hops.size() >= 3
                    || (!e.hops.isEmpty() && e.hops.get(e.hops.size() - 1).errorRate >= 0.25) ? "high" : "medium";
            default -> "medium";
        };
    }

    /** The evidence object stored in failure_patterns.evidence. */
    public static Map<String, Object> evidence(Episode e) {
        Map<String, Object> m = new LinkedHashMap<>();
        switch (e.kind) {
            case Episode.RETRY_STORM -> {
                List<Map<String, Object>> dist = new ArrayList<>();
                for (int i = 0; i < e.attempts.length; i++) {
                    Map<String, Object> b = new LinkedHashMap<>();
                    b.put("attempts", i == e.attempts.length - 1 ? (i + 1) + "+" : Integer.toString(i + 1));
                    b.put("requests", e.attempts[i]);
                    dist.add(b);
                }
                m.put("attempts_distribution", dist);
                m.put("retry_ratio", round(e.peakRetryRatio));
                m.put("retry_ratio_overall", round(e.calls == 0 ? 0 : Math.min(1, Math.max(e.retryCalls, e.resends) / (double) e.calls)));
                m.put("attempts_per_retried_request", round(e.peakAttempts));
                m.put("requests", e.parents);
                m.put("retried_requests", e.retriedParents);
                m.put("retry_calls", e.retryCalls);
                m.put("explicit_resends", e.resends);
                m.put("calls", e.calls);
                m.put("errors", e.errors);
                m.put("error_rate", round(e.calls == 0 ? 0 : e.errors / (double) e.calls));
                m.put("retry_detection", e.resends > 0
                        ? "http.request.resend_count on the CLIENT spans"
                        : "sibling CLIENT spans under one parent span, all failing but the last");
            }
            case Episode.CIRCUIT_BREAKER -> {
                m.put("detection", e.explicitOpenCalls > 0 ? "explicit" : "inferred");
                m.put("basis", e.explicitOpenCalls > 0
                        ? "circuit breaker state reported on the CLIENT spans"
                        : "error burst, then a drop of calls to the callee, measured against its usual rate");
                if (e.inferred) {
                    m.put("error_rate_before", round(e.errorRateBefore));
                    m.put("calls_per_min_before", round(e.callsPerMinBefore));
                    m.put("calls_per_min_during", round(e.callsPerMinDuring));
                    m.put("call_rate_drop", round(drop(e)));
                    m.put("burst_started_at", iso(e.burstStartMs));
                    m.put("open_started_at", iso(e.openStartMs));
                    m.put("recovered_at", e.recoveredAtMs > 0 ? iso(e.recoveredAtMs) : null);
                    m.put("burst_s", Math.max(0, e.openStartMs - e.burstStartMs) / 1000);
                    m.put("open_s", openMs(e) / 1000);
                    m.put("recovered", e.recoveredAtMs > 0);
                    m.put("caller_traffic_ratio", e.callerTrafficRatio < 0 ? null : round(e.callerTrafficRatio));
                }
                m.put("explicit_open_calls", e.explicitOpenCalls);
            }
            case Episode.CASCADE -> {
                List<Map<String, Object>> hops = new ArrayList<>();
                for (Hop h : e.hops) {
                    Map<String, Object> hm = new LinkedHashMap<>();
                    hm.put("service", h.service);
                    hm.put("started_at", iso(h.startedAt));
                    hm.put("error_rate", round(h.errorRate));
                    hm.put("baseline_rate", round(h.baselineRate));
                    hm.put("source", h.source);
                    hops.add(hm);
                }
                m.put("hops", hops);
                m.put("root_suspect", e.hops.isEmpty() ? e.callee : e.hops.get(0).service);
                m.put("depth", Math.max(0, e.hops.size() - 1));
                m.put("lag_s", e.lagMs / 1000.0);
            }
            default -> { }
        }
        List<Map<String, Object>> minutes = new ArrayList<>();
        for (Episode.Point p : e.points) {
            Map<String, Object> pm = new LinkedHashMap<>();
            pm.put("minute", iso(p.minute));
            pm.put("calls", p.calls);
            pm.put("errors", p.errors);
            pm.put("retries", p.retries);
            minutes.add(pm);
        }
        m.put("minutes", minutes);
        return m;
    }

    public static String json(Episode e) {
        try {
            return JSON.writeValueAsString(evidence(e));
        } catch (JsonProcessingException ex) {
            return "{}";
        }
    }

    static long openMs(Episode e) {
        long end = e.recoveredAtMs > 0 ? e.recoveredAtMs : Math.max(e.lastSeen, e.openStartMs);
        return Math.max(0, end - e.openStartMs);
    }

    static double drop(Episode e) {
        if (e.callsPerMinBefore <= 0) return 0;
        return Math.max(0, Math.min(1, 1 - e.callsPerMinDuring / e.callsPerMinBefore));
    }

    static int pct(double v) {
        return (int) Math.round(v * 100);
    }

    static double round(double v) {
        return Math.round(v * 1000) / 1000.0;
    }

    static String iso(long ms) {
        return Instant.ofEpochMilli(ms).toString();
    }

    /** "45 s", "3 min", "1 h 5 min". */
    static String duration(long ms) {
        long s = Math.max(0, ms) / 1000;
        if (s < 120) return s + " s";
        long min = s / 60;
        if (min < 60) return min + " min";
        return (min / 60) + " h " + (min % 60) + " min";
    }
}
