package io.nochaos.oop.stream.common;

import com.google.protobuf.ByteString;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import io.opentelemetry.proto.trace.v1.ScopeSpans;
import io.opentelemetry.proto.trace.v1.Span;
import io.opentelemetry.proto.trace.v1.Status;
import java.util.HexFormat;
import java.util.List;
import java.util.function.Consumer;

/**
 * Decodes an OTLP trace batch of one tenant into {@link SpanRecord}s.
 * Untrusted input: malformed batches, invalid ids and impossible timestamps
 * are dropped (and counted by the caller through the return value), never
 * thrown, so one bad payload cannot crash-loop a job.
 */
public final class Spans {
    private Spans() {}

    /** Spans whose end is further than this in the future are rejected (clock skew guard). */
    static final long MAX_FUTURE_MS = 5 * 60_000L;
    private static final HexFormat HEX = HexFormat.of();

    /** Result of a decode: how many spans were emitted and how many dropped. */
    public record Stats(int emitted, int dropped, boolean malformed) {}

    public static Stats decode(RawRecord r, Consumer<SpanRecord> out) {
        return decode(r.tenant, r.payload, System.currentTimeMillis(), out);
    }

    public static Stats decode(String tenant, byte[] payload, long nowMs, Consumer<SpanRecord> out) {
        if (payload == null) return new Stats(0, 0, true);
        ExportTraceServiceRequest req;
        try {
            req = ExportTraceServiceRequest.parseFrom(payload);
        } catch (Exception e) {
            return new Stats(0, 0, true);
        }
        int emitted = 0, dropped = 0;
        long latestEndNanos = (nowMs + MAX_FUTURE_MS) * 1_000_000L;
        for (ResourceSpans rs : req.getResourceSpansList()) {
            List<KeyValue> res = rs.getResource().getAttributesList();
            String service = Semconv.bound(Semconv.get(res, Semconv.SERVICE_NAME), 128);
            if (service.isEmpty()) service = Semconv.UNKNOWN_SERVICE;
            String env = Semconv.bound(Semconv.resolve(res, Semconv.DEPLOYMENT_ENVIRONMENT), 64);
            String ns = Semconv.bound(Semconv.get(res, Semconv.SERVICE_NAMESPACE), 128);
            String version = Semconv.bound(Semconv.get(res, Semconv.SERVICE_VERSION), 64);
            for (ScopeSpans ss : rs.getScopeSpansList()) {
                String scope = Semconv.bound(ss.getScope().getName(), 128);
                for (Span sp : ss.getSpansList()) {
                    if (!validId(sp.getTraceId(), 16) || !validId(sp.getSpanId(), 8)
                            || (!sp.getParentSpanId().isEmpty() && !validId(sp.getParentSpanId(), 8))) {
                        dropped++;
                        continue;
                    }
                    long start = sp.getStartTimeUnixNano(), end = sp.getEndTimeUnixNano();
                    if (start <= 0 || end < start || end > latestEndNanos) {
                        dropped++;
                        continue;
                    }
                    SpanRecord s = new SpanRecord();
                    s.tenant = tenant;
                    s.environment = env;
                    s.service = service;
                    s.serviceNamespace = ns;
                    s.serviceVersion = version;
                    s.scope = scope;
                    fill(s, sp, res);
                    out.accept(s);
                    emitted++;
                }
            }
        }
        return new Stats(emitted, dropped, false);
    }

    static void fill(SpanRecord s, Span sp, List<KeyValue> res) {
        List<KeyValue> a = sp.getAttributesList();
        s.name = Semconv.bound(sp.getName(), 256);
        // getKindValue: proto3 keeps unknown enum numbers; getKind() would throw on them.
        int kind = sp.getKindValue();
        s.kind = kind >= 0 && kind <= 5 ? kind : SpanRecord.KIND_UNSPECIFIED;
        s.traceId = HEX.formatHex(sp.getTraceId().toByteArray());
        s.spanId = HEX.formatHex(sp.getSpanId().toByteArray());
        s.parentSpanId = sp.getParentSpanId().isEmpty() ? "" : HEX.formatHex(sp.getParentSpanId().toByteArray());
        s.startNanos = sp.getStartTimeUnixNano();
        s.endNanos = sp.getEndTimeUnixNano();
        s.error = sp.getStatus().getCode() == Status.StatusCode.STATUS_CODE_ERROR;
        s.statusMessage = Semconv.bound(sp.getStatus().getMessage(), 512);
        s.httpMethod = Semconv.bound(Semconv.resolve(a, Semconv.HTTP_METHOD), 16);
        s.httpRoute = Semconv.bound(Semconv.get(a, Semconv.HTTP_ROUTE), 128);
        try {
            String code = Semconv.resolve(a, Semconv.HTTP_STATUS);
            s.httpStatus = code.isEmpty() ? 0 : Integer.parseInt(code);
        } catch (NumberFormatException e) {
            s.httpStatus = 0;
        }
        s.rpcSystem = Semconv.bound(Semconv.get(a, Semconv.RPC_SYSTEM), 32);
        s.rpcService = Semconv.bound(Semconv.get(a, Semconv.RPC_SERVICE), 128);
        s.rpcMethod = Semconv.bound(Semconv.get(a, Semconv.RPC_METHOD), 128);
        s.dbSystem = Semconv.bound(Semconv.resolve(a, res, Semconv.DB_SYSTEM), 64);
        s.dbNamespace = Semconv.bound(Semconv.resolve(a, res, Semconv.DB_NAMESPACE), 128);
        s.dbOperation = Semconv.bound(Semconv.resolve(a, Semconv.DB_OPERATION), 64);
        s.messagingSystem = Semconv.bound(Semconv.get(a, Semconv.MESSAGING_SYSTEM), 64);
        s.messagingDestination = Semconv.bound(Semconv.resolve(a, Semconv.MESSAGING_DESTINATION), 128);
        s.serverAddress = Semconv.bound(Semconv.resolve(a, Semconv.SERVER_ADDRESS), 128);
        if (s.serverAddress.isEmpty() && s.kind == SpanRecord.KIND_CLIENT) {
            // Older HTTP client instrumentations (e.g. Python requests on the
            // old semconv) only set http.url: the host still names the peer.
            s.serverAddress = Semconv.bound(Semconv.hostOf(Semconv.resolve(a, Semconv.URL_FULL)), 128);
        }
        s.peerService = Semconv.bound(Semconv.get(a, Semconv.PEER_SERVICE), 128);
        try {
            String resend = Semconv.get(a, Semconv.HTTP_RESEND_COUNT);
            s.resendCount = resend.isEmpty() ? -1 : Math.max(0, Integer.parseInt(resend));
        } catch (NumberFormatException e) {
            s.resendCount = -1;
        }
        for (String key : Semconv.BREAKER_STATE) {
            String v = Semconv.get(a, key);
            if (!v.isEmpty()) {
                s.breakerState = Semconv.bound(v, 32);
                break;
            }
        }
        for (Span.Event ev : sp.getEventsList()) {
            if ("exception".equals(ev.getName())) {
                s.exceptionType = Semconv.bound(Semconv.get(ev.getAttributesList(), Semconv.EXCEPTION_TYPE), 128);
                break;
            }
        }
        for (Span.Link l : sp.getLinksList()) {
            if (s.links.size() >= 16) break; // bounded fan-in
            if (validId(l.getTraceId(), 16) && validId(l.getSpanId(), 8)) {
                s.links.add(HEX.formatHex(l.getTraceId().toByteArray()) + ":" + HEX.formatHex(l.getSpanId().toByteArray()));
            }
        }
    }

    /** Right length and not all zeros (W3C trace context invalid ids). */
    static boolean validId(ByteString id, int length) {
        if (id.size() != length) return false;
        for (int i = 0; i < length; i++) if (id.byteAt(i) != 0) return true;
        return false;
    }
}
