package io.nochaos.oop.stream.insights;

import io.nochaos.oop.stream.common.RawRecord;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.trace.v1.Span;
import io.opentelemetry.proto.trace.v1.Status;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/**
 * Turns error spans into {@link ErrorSample}s. The fingerprint groups errors
 * that differ only in variable parts (ids, numbers, hashes), like the error
 * tracking views of APM products.
 */
public final class ErrorGroups {
    private static final Pattern UUID = Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");
    private static final Pattern HEX = Pattern.compile("\\b(?:0x)?[0-9a-fA-F]{12,}\\b");
    /**
     * Opaque ids that mix letters and digits (product, order, session ids such
     * as "OLJCESPC7Z" or "a1b2c3d4"): 8+ characters with at least one letter
     * and one digit. Replacing only the digits would make each id its own
     * group ("L<n>ECAV<n>KIM", "<n>YMWWN<n>N<n>O").
     */
    private static final Pattern ALNUM_ID = Pattern.compile("\\b(?=[A-Za-z0-9_-]*[0-9])(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{8,}\\b");
    private static final Pattern NUM = Pattern.compile("\\d+");

    private ErrorGroups() {}

    /** Replaces variable tokens so similar messages share one group. */
    public static String normalize(String msg) {
        String m = msg == null ? "" : msg.trim();
        if (m.length() > 300) m = m.substring(0, 300);
        m = UUID.matcher(m).replaceAll("<uuid>");
        m = HEX.matcher(m).replaceAll("<hex>");
        m = ALNUM_ID.matcher(m).replaceAll("<id>");
        return NUM.matcher(m).replaceAll("<n>");
    }

    public static String fingerprint(String tenant, String env, String service, String type, String normalized) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-1");
            md.update(String.join("\u0000", tenant, env, service, type, normalized).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(md.digest()).substring(0, 16);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * The value of an attribute as text, whatever its OTLP type: SDKs send
     * http.response.status_code as an integer, so reading only string values
     * typed every HTTP error without an exception event as "Error".
     */
    static String attr(List<KeyValue> attrs, String key) {
        for (KeyValue kv : attrs) {
            if (!kv.getKey().equals(key)) continue;
            var v = kv.getValue();
            return switch (v.getValueCase()) {
                case STRING_VALUE -> v.getStringValue();
                case INT_VALUE -> Long.toString(v.getIntValue());
                case DOUBLE_VALUE -> {
                    double d = v.getDoubleValue();
                    yield d == Math.rint(d) && !Double.isInfinite(d) ? Long.toString((long) d) : Double.toString(d);
                }
                case BOOL_VALUE -> Boolean.toString(v.getBoolValue());
                default -> "";
            };
        }
        return "";
    }

    public static void from(RawRecord r, Consumer<ErrorSample> out) {
        if (!"traces".equals(r.signal) || r.payload == null) return;
        try {
            for (var rs : ExportTraceServiceRequest.parseFrom(r.payload).getResourceSpansList()) {
                String service = attr(rs.getResource().getAttributesList(), "service.name");
                String env = attr(rs.getResource().getAttributesList(), "deployment.environment.name");
                for (var ss : rs.getScopeSpansList()) {
                    for (Span sp : ss.getSpansList()) {
                        if (sp.getStatus().getCode() != Status.StatusCode.STATUS_CODE_ERROR) continue;
                        String type = "";
                        String message = sp.getStatus().getMessage();
                        String stack = "";
                        for (var ev : sp.getEventsList()) {
                            if (!"exception".equals(ev.getName())) continue;
                            type = attr(ev.getAttributesList(), "exception.type");
                            String m = attr(ev.getAttributesList(), "exception.message");
                            if (!m.isEmpty()) message = m;
                            stack = attr(ev.getAttributesList(), "exception.stacktrace");
                            break;
                        }
                        if (type.isEmpty()) {
                            String code = attr(sp.getAttributesList(), "http.response.status_code");
                            if (code.isEmpty()) code = attr(sp.getAttributesList(), "http.status_code"); // older semantic conventions
                            type = code.isEmpty() ? "Error" : "HTTP " + code;
                        }
                        if (message == null || message.isEmpty()) message = sp.getName();
                        ErrorSample e = new ErrorSample();
                        e.tenant = r.tenant;
                        e.environment = env;
                        e.service = service;
                        e.operation = sp.getName();
                        e.type = type.length() > 200 ? type.substring(0, 200) : type;
                        e.message = normalize(message);
                        e.fingerprint = fingerprint(r.tenant, env, service, e.type, e.message);
                        e.stacktrace = stack.length() > 8000 ? stack.substring(0, 8000) : stack;
                        e.traceId = HexFormat.of().formatHex(sp.getTraceId().toByteArray());
                        e.timestamp = sp.getEndTimeUnixNano() / 1_000_000;
                        out.accept(e);
                    }
                }
            }
        } catch (Exception ignored) {
            // Malformed payloads are counted by usage-aggregator.
        }
    }
}
