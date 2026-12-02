package io.nochaos.oop.stream.graph;

/**
 * Edge classification stored in service_graph_edges_minute.connection_type.
 * Mirrors the servicegraph connector semantics, with two explicit values the
 * connector leaves implicit: {@link #RPC} for a paired synchronous call (the
 * connector's empty string) and {@link #USER} for a request entering the
 * system from outside (the connector's virtual client node), so the API can
 * tell node kinds apart without guessing from names.
 */
public final class ConnectionType {
    private ConnectionType() {}

    /** CLIENT span answered by a SERVER span of another (or the same) service. */
    public static final String RPC = "rpc";
    /** CLIENT span with db.system.name: closes on its own, the server is the database. */
    public static final String DATABASE = "database";
    /** PRODUCER paired with a CONSUMER (through a span link or the parent). */
    public static final String MESSAGING = "messaging_system";
    /** CLIENT span whose callee never reported a span: the server is a virtual (external) node. */
    public static final String VIRTUAL_NODE = "virtual_node";
    /** Root SERVER span: the caller is the pseudo node {@link #USER_NODE}. */
    public static final String USER = "user";

    /** Name of the client node of {@link #USER} edges. */
    public static final String USER_NODE = "user";
}
