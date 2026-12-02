package io.nochaos.oop.stream.patterns;

import io.nochaos.oop.stream.common.JdbcSink;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.sql.Types;

/** Upserts the whole episode row (absolute values), so a replay converges to the same row. */
public class PatternSink extends JdbcSink<Episode> {
    static final String SQL = """
            INSERT INTO failure_patterns (tenant_id, id, environment, kind, caller, callee, operation, started_at, last_seen,
                                          ended_at, status, confidence, severity, summary, evidence, sample_traces)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?::jsonb,?)
            ON CONFLICT (tenant_id, id) DO UPDATE SET last_seen = EXCLUDED.last_seen, ended_at = EXCLUDED.ended_at,
                status = EXCLUDED.status, confidence = EXCLUDED.confidence, severity = EXCLUDED.severity,
                summary = EXCLUDED.summary, evidence = EXCLUDED.evidence, sample_traces = EXCLUDED.sample_traces""";

    @Override
    protected void apply(Connection c, Episode e) throws SQLException {
        try (var st = c.prepareStatement(SQL)) {
            st.setString(1, e.tenant);
            st.setString(2, e.id);
            st.setString(3, e.environment);
            st.setString(4, e.kind);
            st.setString(5, e.caller);
            st.setString(6, e.callee);
            st.setString(7, e.operation);
            st.setTimestamp(8, new Timestamp(e.startedAt));
            st.setTimestamp(9, new Timestamp(Math.max(e.lastSeen, e.startedAt)));
            if (e.endedAt > 0) st.setTimestamp(10, new Timestamp(e.endedAt));
            else st.setNull(10, Types.TIMESTAMP_WITH_TIMEZONE);
            st.setString(11, e.status);
            st.setString(12, e.confidence);
            st.setString(13, e.severity);
            st.setString(14, e.summary);
            st.setString(15, Evidence.json(e));
            st.setArray(16, c.createArrayOf("text", e.samples.toArray()));
            st.executeUpdate();
        }
    }
}
