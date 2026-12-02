package io.nochaos.oop.stream.graph;

import io.nochaos.oop.stream.common.SpanRecord;

/** Small span builders shared by the service graph tests. */
final class GraphFixtures {
    private GraphFixtures() {}

    static final String TRACE = "0af7651916cd43dd8448eb211c80319c";

    static SpanRecord span(String tenant, String env, String service, int kind, String spanId, String parent) {
        SpanRecord s = new SpanRecord();
        s.tenant = tenant;
        s.environment = env;
        s.service = service;
        s.kind = kind;
        s.traceId = TRACE;
        s.spanId = spanId;
        s.parentSpanId = parent;
        s.startNanos = 1_800_000_000_000L * 1_000_000L;
        s.endNanos = s.startNanos + 20_000_000L; // 20 ms
        return s;
    }

    static SpanRecord span(String service, int kind, String spanId, String parent) {
        return span("tenant1", "production", service, kind, spanId, parent);
    }

    static EdgeHalf half(String key, String side, String service, double ms) {
        EdgeHalf h = new EdgeHalf();
        h.pairKey = key;
        h.tenant = "tenant1";
        h.environment = "production";
        h.side = side;
        h.service = service;
        h.latencyMs = ms;
        h.timestampMs = 1_000;
        h.spanIdentity = key + ":" + service;
        return h;
    }
}
