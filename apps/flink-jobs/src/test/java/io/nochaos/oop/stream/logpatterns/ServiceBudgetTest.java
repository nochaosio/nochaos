package io.nochaos.oop.stream.logpatterns;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.streaming.api.operators.KeyedProcessOperator;
import org.apache.flink.streaming.util.KeyedOneInputStreamOperatorTestHarness;
import org.junit.jupiter.api.Test;

class ServiceBudgetTest {
    static LogLine line(String tenant, String service) {
        LogLine l = ServicePatternsTest.line("hello", ServicePatternsTest.T0);
        l.tenant = tenant;
        l.service = service;
        return l;
    }

    @Test
    void boundsServicesPerTenantAndFreesStaleOnes() throws Exception {
        try (var h = new KeyedOneInputStreamOperatorTestHarness<>(new KeyedProcessOperator<>(new ServiceBudget(2)), (LogLine l) -> l.tenant, Types.STRING)) {
            h.open();
            h.setProcessingTime(0);
            h.processElement(line("a", "s1"), 0);
            h.processElement(line("a", "s2"), 0);
            h.processElement(line("a", "s3"), 0); // over budget
            h.processElement(line("a", "s1"), 0); // known: passes
            h.processElement(line("b", "s3"), 0); // another tenant has its own budget
            assertEquals(4, h.getOutput().size());
            // s1 and s2 go silent for days: the sweep frees their slots.
            for (int d = 1; d <= 4; d++) h.setProcessingTime(d * ServiceBudget.DAY);
            h.processElement(line("a", "s3"), 0);
            assertEquals(5, h.getOutput().size());
        }
    }
}
