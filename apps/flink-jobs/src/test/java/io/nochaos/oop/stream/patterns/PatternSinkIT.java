package io.nochaos.oop.stream.patterns;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.sql.Connection;
import java.util.List;
import java.util.Properties;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

/**
 * The upsert against a real failure_patterns table (migration 012). Runs only
 * when OOP_IT_JDBC_URL points at a migrated database, for example
 * jdbc:postgresql://127.0.0.1:55444/oop?user=postgres&amp;password=it.
 */
@EnabledIfEnvironmentVariable(named = "OOP_IT_JDBC_URL", matches = ".+")
class PatternSinkIT {
    @Test
    void upsertIsAbsoluteAndConverges() throws Exception {
        Episode e = Episode.start("it-tenant", "prod", Episode.RETRY_STORM, "checkout", "payment", "POST /charge", 1_791_500_040_000L);
        e.seen(1_791_500_040_000L);
        e.peakAttempts = 3;
        e.peakRetryRatio = 0.5;
        e.sample(List.of("0af7651916cd43dd8448eb211c80319c"));
        Evidence.describe(e);
        try (Connection c = new org.postgresql.Driver().connect(System.getenv("OOP_IT_JDBC_URL"), new Properties())) {
            c.createStatement().execute("DELETE FROM failure_patterns WHERE tenant_id = 'it-tenant'");
            PatternSink sink = new PatternSink();
            sink.apply(c, e);
            sink.apply(c, e); // a replay writes the same row
            try (var rs = c.createStatement().executeQuery(
                    "SELECT status, ended_at, evidence->>'retry_ratio', sample_traces[1], count(*) OVER () FROM failure_patterns WHERE tenant_id = 'it-tenant'")) {
                assertTrue(rs.next());
                assertEquals("active", rs.getString(1));
                assertNull(rs.getTimestamp(2));
                assertEquals("0.5", rs.getString(3));
                assertEquals("0af7651916cd43dd8448eb211c80319c", rs.getString(4));
                assertEquals(1, rs.getInt(5));
            }
            e.resolve(e.lastSeen);
            sink.apply(c, e);
            try (var rs = c.createStatement().executeQuery("SELECT status, ended_at FROM failure_patterns WHERE tenant_id = 'it-tenant'")) {
                assertTrue(rs.next());
                assertEquals("resolved", rs.getString(1));
                assertEquals(e.endedAt, rs.getTimestamp(2).getTime());
            }
            c.createStatement().execute("DELETE FROM failure_patterns WHERE tenant_id = 'it-tenant'");
        }
    }
}
