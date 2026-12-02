package io.nochaos.oop.stream.patterns;

import io.nochaos.oop.stream.common.Keys;
import io.nochaos.oop.stream.common.Semconv;
import io.nochaos.oop.stream.common.SpanRecord;
import java.util.Locale;

/**
 * What failure patterns read from a span: a CLIENT span is one call (one
 * attempt) from its service to a peer, a SERVER span is one request the
 * service handled. Everything else is ignored. A Flink POJO.
 */
public class CallEvent {
    public String tenant = "";
    public String environment = "";
    public String service = "";
    /** Callee (peer.service, server.address, db namespace...); "" for a SERVER span. */
    public String peer = "";
    public String operation = "";
    public boolean server;
    public String traceId = "";
    public String parentSpanId = "";
    public long startMs;
    public double durationMs;
    public boolean error;
    /** http.request.resend_count, -1 when the span does not carry it. */
    public int resendCount = -1;
    /** Normalized circuit breaker state carried by the span ("open", "half_open", "closed"), "" when absent. */
    public String breakerState = "";

    public CallEvent() {}

    /** The call a span describes, or null when the span is neither a CLIENT call to a known peer nor a SERVER request. */
    public static CallEvent of(SpanRecord s) {
        if (s == null || s.tenant == null || s.tenant.isEmpty()) return null;
        boolean server = s.kind == SpanRecord.KIND_SERVER;
        if (!server && s.kind != SpanRecord.KIND_CLIENT) return null;
        String peer = server ? "" : Semconv.bound(s.peer(), 128);
        if (!server && peer.isEmpty()) return null;
        CallEvent e = new CallEvent();
        e.tenant = s.tenant;
        e.environment = s.environment;
        e.service = s.service;
        e.peer = peer;
        e.operation = s.operation();
        e.server = server;
        e.traceId = s.traceId;
        e.parentSpanId = s.parentSpanId;
        e.startMs = s.startMs();
        e.durationMs = s.durationMs();
        e.error = s.error || s.httpStatus >= 500;
        // Explicit evidence when the instrumentation reports it; otherwise
        // retries are inferred from sibling attempts and breakers from the call rate.
        e.resendCount = s.resendCount;
        e.breakerState = normalizeBreakerState(s.breakerState);
        return e;
    }

    /** Normalizes the values breaker libraries report (OPEN, HALF_OPEN, half-open, forced_open...). */
    public static String normalizeBreakerState(String raw) {
        if (raw == null) return "";
        String v = raw.trim().toLowerCase(Locale.ROOT).replace('-', '_').replace(' ', '_');
        return switch (v) {
            case "open", "forced_open" -> "open";
            case "half_open" -> "half_open";
            case "closed", "disabled", "metrics_only" -> "closed";
            default -> "";
        };
    }

    /** Stage-one key: CLIENT calls per (tenant, environment, caller, callee), SERVER requests per (tenant, environment, service). */
    public String seriesKey() {
        return server ? Keys.of(tenant, environment, service, "S", "") : Keys.of(tenant, environment, service, "C", peer);
    }

    public String tenantKey() { return Keys.of(tenant, environment); }
}
