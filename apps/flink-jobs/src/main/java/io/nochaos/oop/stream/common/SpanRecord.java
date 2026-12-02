package io.nochaos.oop.stream.common;

import java.util.ArrayList;
import java.util.List;

/**
 * One span, flattened from OTLP with the OpenTelemetry semantic conventions
 * resolved once (stable names first, deprecated ones as fallback, see
 * {@link Semconv}). Every trace analytics operator reads this instead of
 * parsing protobuf again. A Flink POJO: public fields, no-arg constructor.
 */
public class SpanRecord {
    public static final int KIND_UNSPECIFIED = 0;
    public static final int KIND_INTERNAL = 1;
    public static final int KIND_SERVER = 2;
    public static final int KIND_CLIENT = 3;
    public static final int KIND_PRODUCER = 4;
    public static final int KIND_CONSUMER = 5;

    /** Platform tenant (x-tenant-id), never taken from the payload. */
    public String tenant = "";
    /** deployment.environment.name; "" when absent. */
    public String environment = "";
    /** service.name; {@link Semconv#UNKNOWN_SERVICE} when absent. */
    public String service = "";
    public String serviceNamespace = "";
    public String serviceVersion = "";
    /** Instrumentation scope name. */
    public String scope = "";

    public String name = "";
    public int kind;
    /** Lowercase hex ids; parentSpanId is "" for a root span. */
    public String traceId = "";
    public String spanId = "";
    public String parentSpanId = "";
    public long startNanos;
    public long endNanos;
    /** Span status ERROR. */
    public boolean error;
    public String statusMessage = "";

    public String httpMethod = "";
    public String httpRoute = "";
    /** http.response.status_code, 0 when absent. */
    public int httpStatus;
    public String rpcSystem = "";
    public String rpcService = "";
    public String rpcMethod = "";
    public String dbSystem = "";
    public String dbNamespace = "";
    public String dbOperation = "";
    public String messagingSystem = "";
    public String messagingDestination = "";
    public String serverAddress = "";
    public String peerService = "";
    /** exception.type of the first exception event, "" when none. */
    public String exceptionType = "";
    /** http.request.resend_count (0 = first attempt), -1 when absent. */
    public int resendCount = -1;
    /** Circuit breaker state reported by the client (resilience4j.circuitbreaker.state or circuit_breaker.state), "" when absent. */
    public String breakerState = "";
    /** Links as "traceId:spanId" (hex), used to pair messaging consumers with producers. */
    public List<String> links = new ArrayList<>();

    public SpanRecord() {}

    public long startMs() { return startNanos / 1_000_000L; }

    public double durationMs() {
        long d = endNanos - startNanos;
        return d <= 0 ? 0d : d / 1_000_000d;
    }

    public boolean isRoot() { return parentSpanId.isEmpty(); }

    public boolean isServerSide() { return kind == KIND_SERVER || kind == KIND_CONSUMER; }

    public boolean isClientSide() { return kind == KIND_CLIENT || kind == KIND_PRODUCER; }

    /**
     * The operation a user recognizes: "GET /api/cart" for HTTP servers with a
     * route (semconv span name), the RPC method, the database operation, else
     * the span name. Bounded to 128 characters.
     */
    public String operation() {
        String op;
        if (!httpRoute.isEmpty()) {
            op = httpMethod.isEmpty() ? httpRoute : httpMethod + " " + httpRoute;
        } else if (!rpcMethod.isEmpty()) {
            op = rpcService.isEmpty() ? rpcMethod : rpcService + "/" + rpcMethod;
        } else {
            op = name;
        }
        return Semconv.bound(op, 128);
    }

    /** The peer named by a client span: peer.service, then server.address, then the db or messaging system. */
    public String peer() {
        if (!peerService.isEmpty()) return peerService;
        if (!dbSystem.isEmpty()) {
            boolean named = !dbNamespace.isEmpty() && !dbNamespace.chars().allMatch(Character::isDigit);
            return named ? dbSystem + ":" + dbNamespace : dbSystem;
        }
        if (!serverAddress.isEmpty()) return serverAddress;
        if (!messagingSystem.isEmpty()) return messagingDestination.isEmpty() ? messagingSystem : messagingDestination;
        return "";
    }

    /** Identity of a service across the platform: tenant, environment, service (collision-free, see {@link Keys}). */
    public String serviceKey() { return Keys.of(tenant, environment, service); }
}
