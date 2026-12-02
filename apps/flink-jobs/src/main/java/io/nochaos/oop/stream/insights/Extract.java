package io.nochaos.oop.stream.insights;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.nochaos.oop.stream.common.RawRecord;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.resource.v1.Resource;
import java.util.function.Consumer;

/** Pulls {@link Observation}s out of OTLP traces, logs and JSON events. */
public final class Extract {
    private static final ObjectMapper JSON = new ObjectMapper();

    private Extract() {}

    static String attr(Resource r, String key) {
        for (KeyValue kv : r.getAttributesList()) if (kv.getKey().equals(key)) return kv.getValue().getStringValue();
        return "";
    }

    public static void from(RawRecord r, Consumer<Observation> out) {
        try {
            switch (r.signal) {
                case "traces" -> {
                    for (var rs : ExportTraceServiceRequest.parseFrom(r.payload).getResourceSpansList()) {
                        String svc = attr(rs.getResource(), "service.name");
                        String env = attr(rs.getResource(), "deployment.environment.name");
                        long spans = 0;
                        for (var ss : rs.getScopeSpansList()) {
                            for (var sp : ss.getSpansList()) {
                                spans++;
                                // Count a trace once: at its root span (no parent).
                                if (sp.getParentSpanId().isEmpty()) {
                                    out.accept(new Observation(r.tenant, "trace", null, Hll.hash(sp.getTraceId().toByteArray()), 1));
                                }
                            }
                        }
                        if (!svc.isEmpty()) out.accept(new Observation(r.tenant, "service", svc + "|" + env, 0, 1));
                        out.accept(new Observation(r.tenant, "spans", null, 0, spans));
                    }
                }
                case "logs" -> {
                    for (var rl : ExportLogsServiceRequest.parseFrom(r.payload).getResourceLogsList())
                        for (var sl : rl.getScopeLogsList())
                            for (var lr : sl.getLogRecordsList())
                                out.accept(new Observation(r.tenant, "log", severity(lr.getSeverityNumberValue(), lr.getSeverityText()), 0, 1));
                }
                case "events" -> {
                    String type = JSON.readTree(r.payload).path("event_type").asText("event");
                    out.accept(new Observation(r.tenant, "event", type.length() > 64 ? type.substring(0, 64) : type, 0, 1));
                }
                default -> { }
            }
        } catch (Exception ignored) {
            // Malformed payloads are counted by usage-aggregator, not here.
        }
    }

    /** Maps OTLP severity numbers to five buckets. */
    static String severity(int number, String text) {
        if (number >= 17) return "error";
        if (number >= 13) return "warn";
        if (number >= 9) return "info";
        if (number >= 1) return "debug";
        String t = text == null ? "" : text.toLowerCase();
        if (t.startsWith("err") || t.startsWith("fatal") || t.startsWith("crit")) return "error";
        if (t.startsWith("warn")) return "warn";
        if (t.startsWith("info")) return "info";
        if (t.startsWith("debug") || t.startsWith("trace")) return "debug";
        return "unset";
    }
}
