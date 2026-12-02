package io.nochaos.oop.stream.graph;

/**
 * One side of a call, extracted from a single span. A CLIENT or PRODUCER span
 * is keyed by its own span id, a SERVER or CONSUMER span by its parent span id
 * (or by the producer named in a span link), so both halves of a call carry
 * the same {@link #pairKey} and meet in the same keyed state. The key always
 * starts with tenant and environment, so halves of different tenants or
 * environments never pair. A Flink POJO.
 */
public class EdgeHalf {
    public static final String CLIENT = "client";
    public static final String SERVER = "server";

    /** Keys.of(tenant, environment, traceId, spanId-of-the-call). */
    public String pairKey = "";
    public String tenant = "";
    public String environment = "";
    /** traceId:spanId of the span itself (deduplicates fan-out deliveries). */
    public String spanIdentity = "";
    public String side = CLIENT;
    public String service = "";
    public double latencyMs;
    public boolean failed;
    /** "" or {@link ConnectionType#MESSAGING} (PRODUCER/CONSUMER spans). */
    public String connectionType = "";
    /** Span start, epoch ms (the call's event time). */
    public long timestampMs;
    /** Peer named by the client span (peer.service, then server.address), for a virtual node on expiry. */
    public String peer = "";
    /** Database the client span talks to; closes the edge without a server span. */
    public String dbName = "";
    /** SERVER span without a parent: the caller is outside the system. */
    public boolean rootServer;
    /**
     * Marker, not a call: a CLIENT span keyed by its parent's span id. When that
     * parent is itself a CLIENT span of the same service, the parent wraps this
     * call (.NET's gRPC client span around its HttpClient span, an SDK span
     * around the HTTP request) and is no call to an unknown peer.
     */
    public boolean nestedClient;

    public EdgeHalf() {}

    public boolean isClient() { return CLIENT.equals(side); }

    public boolean isMessaging() { return ConnectionType.MESSAGING.equals(connectionType); }
}
