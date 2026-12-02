package io.nochaos.oop.stream.schema;

import static org.junit.jupiter.api.Assertions.*;

import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.streaming.api.operators.KeyedProcessOperator;
import org.apache.flink.streaming.runtime.streamrecord.StreamRecord;
import org.apache.flink.streaming.util.KeyedOneInputStreamOperatorTestHarness;
import org.junit.jupiter.api.Test;

class SubjectGateTest {
    static Observation subject(String tenant, String name) {
        Observation o = SubjectSchemaTest.obs(0, 1);
        o.tenant = tenant;
        o.subject = name;
        return o;
    }

    @Test
    void boundsSubjectsPerServiceAndReportsOnce() throws Exception {
        try (var h = new KeyedOneInputStreamOperatorTestHarness<>(new KeyedProcessOperator<>(new SubjectGate()),
                Observation::serviceKey, Types.STRING)) {
            h.open();
            h.setProcessingTime(1_000);
            for (int i = 0; i < SubjectGate.MAX_SUBJECTS + 50; i++) h.processElement(new StreamRecord<>(subject("abcdefgh", "op-" + i)));
            // Known subjects still pass once the limit is reached; another tenant has its own budget.
            h.processElement(new StreamRecord<>(subject("abcdefgh", "op-0")));
            h.processElement(new StreamRecord<>(subject("zyxwvuts", "op-999")));
            assertEquals(SubjectGate.MAX_SUBJECTS + 2, h.extractOutputValues().size());
            var changes = h.getSideOutput(SchemaDriftJob.CHANGES);
            assertEquals(1, changes.size());
            SchemaChange c = changes.peek().getValue();
            assertEquals(SchemaChange.LIMIT_REACHED, c.kind);
            assertEquals("abcdefgh", c.tenant);
            assertEquals("checkout", c.service);

            // A day later the idle subjects are forgotten and the state is gone.
            h.setProcessingTime(1_000 + SubjectGate.IDLE_MS + SubjectGate.SWEEP_MS);
            assertEquals(0, h.numKeyedStateEntries());
        }
    }
}
