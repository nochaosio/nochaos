package io.nochaos.oop.stream.logpatterns;

import io.nochaos.oop.stream.common.RawRecord;
import io.nochaos.oop.stream.common.Semconv;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/**
 * OTLP logs (ExportLogsServiceRequest per Kafka record) to masked
 * {@link LogLine}s. Every log record becomes one line, with or without a body.
 * Malformed payloads are skipped: usage-aggregator already counts them.
 */
public final class LogDecoder {
    private LogDecoder() {}

    static final int MAX_SERVICE = 128;
    static final int MAX_ENVIRONMENT = 64;
    static final int MAX_MAP_KEYS = 32;
    /** Event time is bounded around the Kafka time, so a skewed client clock cannot move minutes. */
    static final long MAX_PAST_MS = 10 * 60_000;
    static final long MAX_FUTURE_MS = 2_000;

    public static void decode(RawRecord r, Consumer<LogLine> out) {
        if (r == null || r.payload == null) return;
        ExportLogsServiceRequest req;
        try {
            req = ExportLogsServiceRequest.parseFrom(r.payload);
        } catch (Exception e) {
            return;
        }
        for (ResourceLogs rl : req.getResourceLogsList()) {
            List<KeyValue> res = rl.getResource().getAttributesList();
            String service = Semconv.bound(Semconv.resolve(res, Semconv.SERVICE_NAME), MAX_SERVICE);
            if (service.isEmpty()) service = Semconv.UNKNOWN_SERVICE;
            String env = Semconv.bound(Semconv.resolve(res, Semconv.DEPLOYMENT_ENVIRONMENT), MAX_ENVIRONMENT);
            for (ScopeLogs sl : rl.getScopeLogsList()) {
                for (LogRecord lr : sl.getLogRecordsList()) {
                    try {
                        out.accept(line(r, service, env, lr));
                    } catch (RuntimeException ignored) {
                        // One odd record never stops the others (or the job).
                    }
                }
            }
        }
    }

    static LogLine line(RawRecord r, String service, String env, LogRecord lr) {
        LogLine l = new LogLine();
        l.tenant = r.tenant;
        l.environment = env;
        l.service = service;
        String body = body(lr.getBody());
        l.lines = Masker.lineCount(body);
        l.text = Masker.mask(Masker.firstLine(body));
        l.severity = severity(lr.getSeverityNumberValue(), lr.getSeverityText());
        l.bytes = lr.getSerializedSize();
        l.ts = eventTime(lr, r.timestamp);
        return l;
    }

    /**
     * The text a template is mined from. Strings as they are; scalars as text
     * (masked later); a map body uses its "message"/"msg" string when it has
     * one, otherwise a stable rendering of its keys ("a=<*> b=<*>", sorted),
     * so structured logs with the same shape share a template.
     */
    static String body(AnyValue v) {
        return switch (v.getValueCase()) {
            case STRING_VALUE -> v.getStringValue();
            case INT_VALUE -> Long.toString(v.getIntValue());
            case DOUBLE_VALUE -> Double.toString(v.getDoubleValue());
            case BOOL_VALUE -> Boolean.toString(v.getBoolValue());
            case KVLIST_VALUE -> map(v.getKvlistValue().getValuesList());
            case ARRAY_VALUE -> "<array>";
            case BYTES_VALUE -> "<bytes>";
            default -> "";
        };
    }

    private static String map(List<KeyValue> kvs) {
        for (String k : new String[] {"message", "msg"}) {
            for (KeyValue kv : kvs) {
                if (k.equals(kv.getKey()) && kv.getValue().hasStringValue()) return kv.getValue().getStringValue();
            }
        }
        List<String> keys = new ArrayList<>();
        for (KeyValue kv : kvs) {
            if (keys.size() >= MAX_MAP_KEYS) break;
            keys.add(Semconv.bound(kv.getKey(), 64).replaceAll("\\s+", "_"));
        }
        keys.sort(null);
        StringBuilder sb = new StringBuilder();
        for (String k : keys) {
            if (sb.length() > 0) sb.append(' ');
            sb.append(k).append("=<*>");
        }
        return sb.toString();
    }

    static long eventTime(LogRecord lr, long kafkaMs) {
        long nanos = lr.getTimeUnixNano() != 0 ? lr.getTimeUnixNano() : lr.getObservedTimeUnixNano();
        if (kafkaMs <= 0) return nanos > 0 ? nanos / 1_000_000 : 0;
        if (nanos <= 0) return kafkaMs;
        long ms = nanos / 1_000_000;
        return Math.max(kafkaMs - MAX_PAST_MS, Math.min(kafkaMs + MAX_FUTURE_MS, ms));
    }

    /** OTLP severity to five buckets, the same mapping as insights (Extract.severity). */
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
