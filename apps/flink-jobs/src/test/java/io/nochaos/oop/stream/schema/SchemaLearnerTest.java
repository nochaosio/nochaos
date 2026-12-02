package io.nochaos.oop.stream.schema;

import static org.junit.jupiter.api.Assertions.*;

import java.util.List;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.streaming.api.operators.KeyedProcessOperator;
import org.apache.flink.streaming.runtime.streamrecord.StreamRecord;
import org.apache.flink.streaming.util.KeyedOneInputStreamOperatorTestHarness;
import org.junit.jupiter.api.Test;

class SchemaLearnerTest {
    static KeyedOneInputStreamOperatorTestHarness<String, Observation, AttributeSnapshot> harness() throws Exception {
        var h = new KeyedOneInputStreamOperatorTestHarness<>(new KeyedProcessOperator<>(new SchemaLearner()),
                Observation::subjectKey, Types.STRING);
        h.open();
        return h;
    }

    @Test
    void flushesTheSchemaAndSendsChangesToTheSideOutput() throws Exception {
        try (var h = harness()) {
            h.setProcessingTime(1_000);
            for (int m = 0; m <= 11; m++) h.processElement(new StreamRecord<>(SubjectSchemaTest.obs(m, 20, SubjectSchemaTest.BASE)));
            assertTrue(h.extractOutputValues().isEmpty(), "nothing before the flush");
            h.setProcessingTime(1_000 + SchemaLearner.FLUSH_MS);
            List<AttributeSnapshot> snaps = h.extractOutputValues();
            assertEquals(1, snaps.size());
            AttributeSnapshot s = snaps.get(0);
            assertEquals("GET /items", s.subject);
            assertEquals(List.of("attribute/http.request.method", "attribute/http.response.status_code", "attribute/http.route", "resource/service.name"),
                    s.rows.stream().map(r -> r.scope + "/" + r.attribute).toList());
            assertEquals("int", s.rows.get(1).valueType);
            assertEquals(3, s.rows.get(1).cardinality);

            h.processElement(new StreamRecord<>(SubjectSchemaTest.obs(12, 20, SubjectSchemaTest.with(SubjectSchemaTest.BASE, "user.id:string"))));
            h.processElement(new StreamRecord<>(SubjectSchemaTest.obs(13, 20, SubjectSchemaTest.BASE)));
            var changes = h.getSideOutput(SchemaDriftJob.CHANGES);
            assertEquals(1, changes.size());
            assertEquals("user.id", changes.peek().getValue().attribute);
        }
    }

    @Test
    void stateSurvivesASnapshotAndIdleSubjectsAreForgotten() throws Exception {
        var h = harness();
        h.setProcessingTime(1_000);
        for (int m = 0; m <= 11; m++) h.processElement(new StreamRecord<>(SubjectSchemaTest.obs(m, 20, SubjectSchemaTest.BASE)));
        var snapshot = h.snapshot(1, 1);
        h.close();

        h = new KeyedOneInputStreamOperatorTestHarness<>(new KeyedProcessOperator<>(new SchemaLearner()), Observation::subjectKey, Types.STRING);
        h.initializeState(snapshot);
        h.open();
        h.setProcessingTime(2_000);
        // Learned state restored: a new key right after the restore is a change, not learning.
        h.processElement(new StreamRecord<>(SubjectSchemaTest.obs(12, 20, SubjectSchemaTest.with(SubjectSchemaTest.BASE, "user.id:string"))));
        h.processElement(new StreamRecord<>(SubjectSchemaTest.obs(13, 20, SubjectSchemaTest.BASE)));
        assertEquals(1, h.getSideOutput(SchemaDriftJob.CHANGES).size());
        assertEquals(1, h.numKeyedStateEntries());
        h.setProcessingTime(2_000 + SchemaLearner.FLUSH_MS);
        h.setProcessingTime(2_000 + SchemaLearner.IDLE_MS);
        assertEquals(0, h.numKeyedStateEntries(), "idle subject cleared");
        h.close();
    }
}
