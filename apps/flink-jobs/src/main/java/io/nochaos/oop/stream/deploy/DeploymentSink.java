package io.nochaos.oop.stream.deploy;

import io.nochaos.oop.stream.common.JdbcSink;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.sql.Types;

/** Upserts a deployment and its operations as absolute values, in one transaction. */
public class DeploymentSink extends JdbcSink<DeploymentUpdate> {
    static final String UPSERT_DEPLOYMENT = """
            INSERT INTO deployments (id, tenant_id, environment, service, version, previous_version, started_at, last_seen,
                                     status, verdict, verdict_at, comparison, new_share, summary)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?::jsonb)
            ON CONFLICT (tenant_id, id) DO UPDATE SET environment=EXCLUDED.environment, service=EXCLUDED.service,
                version=EXCLUDED.version, previous_version=EXCLUDED.previous_version, started_at=EXCLUDED.started_at,
                last_seen=EXCLUDED.last_seen, status=EXCLUDED.status, verdict=EXCLUDED.verdict, verdict_at=EXCLUDED.verdict_at,
                comparison=EXCLUDED.comparison, new_share=EXCLUDED.new_share, summary=EXCLUDED.summary""";
    static final String UPSERT_OPERATION = """
            INSERT INTO deployment_operations (tenant_id, deployment_id, operation, baseline, concurrent, candidate, verdict, reasons, updated_at)
            VALUES (?,?,?,?::jsonb,?::jsonb,?::jsonb,?,?,now())
            ON CONFLICT (tenant_id, deployment_id, operation) DO UPDATE SET baseline=EXCLUDED.baseline,
                concurrent=EXCLUDED.concurrent, candidate=EXCLUDED.candidate, verdict=EXCLUDED.verdict,
                reasons=EXCLUDED.reasons, updated_at=EXCLUDED.updated_at""";

    @Override
    protected void apply(Connection c, DeploymentUpdate u) throws SQLException {
        c.setAutoCommit(false);
        try (var dep = c.prepareStatement(UPSERT_DEPLOYMENT); var op = c.prepareStatement(UPSERT_OPERATION)) {
            dep.setString(1, u.id);
            dep.setString(2, u.tenant);
            dep.setString(3, u.environment);
            dep.setString(4, u.service);
            dep.setString(5, u.version);
            dep.setString(6, u.previousVersion);
            dep.setTimestamp(7, new Timestamp(u.startedAt));
            dep.setTimestamp(8, new Timestamp(Math.max(u.lastSeen, u.startedAt)));
            dep.setString(9, u.status);
            dep.setString(10, u.verdict);
            if (u.verdictAt > 0) dep.setTimestamp(11, new Timestamp(u.verdictAt));
            else dep.setNull(11, Types.TIMESTAMP_WITH_TIMEZONE);
            dep.setString(12, u.comparison);
            dep.setDouble(13, Double.isFinite(u.newShare) ? u.newShare : 0);
            dep.setString(14, u.summary);
            dep.executeUpdate();
            for (DeploymentUpdate.Op o : u.ops) {
                op.setString(1, u.tenant);
                op.setString(2, u.id);
                op.setString(3, o.operation);
                op.setString(4, o.baseline);
                op.setString(5, o.concurrent);
                op.setString(6, o.candidate);
                op.setString(7, o.verdict);
                op.setArray(8, c.createArrayOf("text", o.reasons.toArray(new String[0])));
                op.addBatch();
            }
            op.executeBatch();
            c.commit();
        } catch (SQLException e) {
            try {
                c.rollback();
            } catch (SQLException ignored) {
                // the connection is replaced by JdbcSink on failure
            }
            throw e;
        } finally {
            try {
                c.setAutoCommit(true);
            } catch (SQLException ignored) {
                // idem
            }
        }
    }
}
