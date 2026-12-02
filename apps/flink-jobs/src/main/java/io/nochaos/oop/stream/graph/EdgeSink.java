package io.nochaos.oop.stream.graph;

import io.nochaos.oop.stream.common.JdbcSink;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Timestamp;

/**
 * Upserts absolute minute totals into service_graph_edges_minute. A replay
 * after a checkpoint restore rewrites the same values (the research
 * GraphCypher sink incremented counters and double counted on replay). The
 * WHERE clause keeps a row from going backwards: within its lifetime a
 * bucket only grows, so a write with fewer calls is a stale replay.
 */
public class EdgeSink extends JdbcSink<EdgeBucket> {
    static final String UPSERT = """
            INSERT INTO service_graph_edges_minute (tenant_id, environment, client, server, connection_type, minute,
                calls, errors, client_sum_ms, server_sum_ms, client_hist, server_hist)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT (tenant_id, environment, client, server, connection_type, minute) DO UPDATE SET
                calls = EXCLUDED.calls, errors = EXCLUDED.errors,
                client_sum_ms = EXCLUDED.client_sum_ms, server_sum_ms = EXCLUDED.server_sum_ms,
                client_hist = EXCLUDED.client_hist, server_hist = EXCLUDED.server_hist
            WHERE service_graph_edges_minute.calls <= EXCLUDED.calls""";

    @Override
    protected void apply(Connection c, EdgeBucket b) throws SQLException {
        try (var st = c.prepareStatement(UPSERT)) {
            st.setString(1, b.tenant);
            st.setString(2, b.environment);
            st.setString(3, b.client);
            st.setString(4, b.server);
            st.setString(5, b.connectionType);
            st.setTimestamp(6, new Timestamp(b.minute));
            st.setLong(7, b.calls);
            st.setLong(8, b.errors);
            st.setDouble(9, b.clientHist.sumMs);
            st.setDouble(10, b.serverHist.sumMs);
            st.setArray(11, c.createArrayOf("bigint", b.clientHist.boxed()));
            st.setArray(12, c.createArrayOf("bigint", b.serverHist.boxed()));
            st.executeUpdate();
        }
    }
}
