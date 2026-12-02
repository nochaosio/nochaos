package io.nochaos.oop.stream.schema;

import static org.junit.jupiter.api.Assertions.*;

import io.nochaos.oop.stream.common.RawRecord;
import org.apache.flink.streaming.api.environment.StreamExecutionEnvironment;
import org.junit.jupiter.api.Test;

class SchemaDriftJobTest {
    @Test
    void changeUpsertNeverOverwritesTheAcknowledgement() {
        String update = SchemaDriftJob.ChangeSink.UPSERT.substring(SchemaDriftJob.ChangeSink.UPSERT.indexOf("DO UPDATE"));
        assertFalse(update.contains("acked"), update);
        assertTrue(update.contains("detected_at = EXCLUDED.detected_at"));
    }

    @Test
    void attributeRowsAreAbsolute() {
        String up = SchemaDriftJob.AttributeSink.UPSERT;
        assertTrue(up.contains("cardinality_estimate = EXCLUDED.cardinality_estimate"));
        assertFalse(up.contains("+"), "no increments: a replay must converge");
        assertTrue(SchemaDriftJob.AttributeSink.PRUNE.contains("scope || '/' || attribute"));
        assertEquals("resource/host.name", Observation.Attr.key("resource", "host.name"));
    }

    @Test
    void jobGraphBuildsWithStableUids() {
        var env = StreamExecutionEnvironment.getExecutionEnvironment();
        SchemaDriftJob.attach(env.fromData(new RawRecord("abcdefgh", "traces", 0, 0, 0, new byte[0])));
        var graph = env.getStreamGraph();
        var uids = new java.util.HashSet<String>();
        graph.getStreamNodes().forEach(n -> { if (n.getTransformationUID() != null) uids.add(n.getTransformationUID()); });
        assertTrue(uids.containsAll(java.util.List.of("schema-decode", "schema-subject-gate", "schema-learner",
                "postgres-schema-attributes", "postgres-schema-changes")), uids.toString());
    }
}
