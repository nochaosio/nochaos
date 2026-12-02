package io.nochaos.oop.stream.slo;

import io.nochaos.oop.stream.common.JdbcSink;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Timestamp;

/**
 * Upserts SLI minutes with absolute counts. The counts of a minute only grow,
 * so a row is replaced only by one with at least as many events: a replay
 * converges to the same rows, and a minute rebuilt from a partial state (late
 * spans after the bucket left the state) can never shrink what was written.
 */
public class SliSink extends JdbcSink<SliRow.Batch> {
    static final String UPSERT = """
            INSERT INTO slo_sli_minute (tenant_id, environment, service, operation, minute, total, errors, hist)
            VALUES (?,?,?,?,?,?,?,?)
            ON CONFLICT (tenant_id, environment, service, operation, minute) DO UPDATE
              SET total = EXCLUDED.total, errors = EXCLUDED.errors, hist = EXCLUDED.hist
              WHERE slo_sli_minute.total <= EXCLUDED.total""";

    @Override
    protected void apply(Connection c, SliRow.Batch b) throws SQLException {
        if (b.rows.isEmpty()) return;
        try (var st = c.prepareStatement(UPSERT)) {
            for (SliRow r : b.rows) {
                Long[] hist = new Long[r.hist.length];
                for (int i = 0; i < hist.length; i++) hist[i] = r.hist[i];
                st.setString(1, r.tenant);
                st.setString(2, r.environment);
                st.setString(3, r.service);
                st.setString(4, r.operation);
                st.setTimestamp(5, new Timestamp(r.minute));
                st.setLong(6, r.total);
                st.setLong(7, r.errors);
                st.setArray(8, c.createArrayOf("bigint", hist));
                st.addBatch();
            }
            st.executeBatch();
        }
    }
}
