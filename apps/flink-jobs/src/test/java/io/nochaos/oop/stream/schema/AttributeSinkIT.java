package io.nochaos.oop.stream.schema;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;

import java.sql.Connection;
import java.util.Properties;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

/**
 * The schema upsert against a real schema_attributes table (migration 014):
 * an unchanged row is not rewritten each minute, a change or a last_seen 5
 * minutes behind is. Runs only when OOP_IT_JDBC_URL points at a migrated
 * database.
 */
@EnabledIfEnvironmentVariable(named = "OOP_IT_JDBC_URL", matches = ".+")
class AttributeSinkIT {
    static final long T0 = 1_791_500_040_000L;

    static AttributeSnapshot snapshot(String type, long cardinality, long lastSeen) {
        var s = new AttributeSnapshot();
        s.tenant = "it-tenant";
        s.environment = "prod";
        s.service = "checkout";
        s.signal = "traces";
        s.subject = "POST /pay";
        var r = new AttributeSnapshot.Row();
        r.scope = "attribute";
        r.attribute = "http.route";
        r.valueType = type;
        r.cardinality = cardinality;
        r.firstSeen = T0;
        r.lastSeen = lastSeen;
        s.rows.add(r);
        return s;
    }

    /** xmin changes only when the row is rewritten. */
    static String version(Connection c) throws Exception {
        try (var rs = c.createStatement().executeQuery(
                "SELECT xmin::text || '/' || extract(epoch FROM last_seen)::bigint FROM schema_attributes WHERE tenant_id = 'it-tenant'")) {
            rs.next();
            return rs.getString(1);
        }
    }

    @Test
    void unchangedRowsAreNotRewrittenEveryMinute() throws Exception {
        try (Connection c = new org.postgresql.Driver().connect(System.getenv("OOP_IT_JDBC_URL"), new Properties())) {
            c.createStatement().execute("DELETE FROM schema_attributes WHERE tenant_id = 'it-tenant'");
            var sink = new SchemaDriftJob.AttributeSink();
            sink.apply(c, snapshot("string", 3, T0));
            String first = version(c);
            sink.apply(c, snapshot("string", 3, T0 + 60_000)); // next minute, nothing changed
            assertEquals(first, version(c), "an unchanged row one minute later was rewritten");
            sink.apply(c, snapshot("string", 4, T0 + 120_000)); // cardinality moved
            String second = version(c);
            assertNotEquals(first, second, "a changed cardinality was not written");
            sink.apply(c, snapshot("string", 4, T0 + 120_000 + 6 * 60_000)); // last_seen 6 minutes behind
            assertNotEquals(second, version(c), "a last_seen more than 5 minutes behind was not moved");
            c.createStatement().execute("DELETE FROM schema_attributes WHERE tenant_id = 'it-tenant'");
        }
    }
}
