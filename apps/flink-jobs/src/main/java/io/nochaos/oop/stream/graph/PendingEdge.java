package io.nochaos.oop.stream.graph;

/** The half-built call held in keyed state while it waits for its other side. A Flink POJO. */
public class PendingEdge {
    public String tenant = "";
    public String environment = "";
    public String client = "";
    public String server = "";
    public double clientLatencyMs;
    public double serverLatencyMs;
    public boolean hasClientLatency;
    public boolean hasServerLatency;
    public boolean failed;
    public String connectionType = "";
    public String peer = "";
    public boolean rootServer;
    public long timestampMs;
    public long expiryTs;

    public PendingEdge() {}

    /** True once both ends are known: the moment the edge is a real observed call. */
    public boolean isComplete() { return !client.isEmpty() && !server.isEmpty(); }

    public void merge(EdgeHalf h) {
        tenant = h.tenant;
        environment = h.environment;
        if (h.isClient()) {
            client = h.service;
            clientLatencyMs = h.latencyMs;
            hasClientLatency = true;
            if (!h.peer.isEmpty()) peer = h.peer;
            // A database call is one span: the client already knows the server,
            // so the edge closes here instead of waiting for a span that never comes.
            // The database name identifies a peer; it is not a server-side measurement.
            if (!h.dbName.isEmpty()) {
                connectionType = ConnectionType.DATABASE;
                server = h.dbName;
            }
        } else {
            server = h.service;
            serverLatencyMs = h.latencyMs;
            hasServerLatency = true;
            rootServer = rootServer || h.rootServer;
        }
        // Messaging is a property of the call, so either side may establish it;
        // database, the stronger classification, is never downgraded.
        if (!ConnectionType.DATABASE.equals(connectionType) && h.isMessaging()) {
            connectionType = ConnectionType.MESSAGING;
        }
        failed = failed || h.failed;
        if (h.timestampMs > 0 && (timestampMs == 0 || h.timestampMs < timestampMs)) timestampMs = h.timestampMs;
    }
}
