package io.nochaos.oop.stream.deploy;

import static org.junit.jupiter.api.Assertions.*;

import io.nochaos.oop.stream.common.SpanRecord;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.api.java.functions.KeySelector;
import org.apache.flink.streaming.api.operators.KeyedProcessOperator;
import org.apache.flink.streaming.util.KeyedOneInputStreamOperatorTestHarness;
import org.junit.jupiter.api.Test;

class ServiceLimiterTest {
    static SpanRecord span(String tenant, String env, String service) {
        SpanRecord s = new SpanRecord();
        s.tenant = tenant;
        s.environment = env;
        s.service = service;
        s.serviceVersion = "1.0.0";
        s.kind = SpanRecord.KIND_SERVER;
        return s;
    }

    @Test
    void boundsServicesPerTenantAndFreesIdleOnes() throws Exception {
        var h = new KeyedOneInputStreamOperatorTestHarness<>(new KeyedProcessOperator<>(new ServiceLimiter(2)),
                (KeySelector<SpanRecord, String>) s -> s.tenant, Types.STRING);
        h.open();
        h.setProcessingTime(1_000);
        h.processElement(span("t1", "prod", "a"), 0);
        h.processElement(span("t1", "prod", "b"), 0);
        h.processElement(span("t1", "prod", "c"), 0); // third service of t1: dropped
        h.processElement(span("t1", "staging", "a"), 0); // another environment is another service
        h.processElement(span("t1", "prod", "a"), 0); // known: admitted
        h.processElement(span("t2", "prod", "c"), 0); // other tenant: own bound
        assertEquals(4, h.extractOutputValues().size());
        assertTrue(h.extractOutputValues().stream().noneMatch(s -> s.tenant.equals("t1") && s.service.equals("c")));

        // A day later both services of t1 are idle and free their slots.
        h.setProcessingTime(1_000 + ServiceLimiter.IDLE_MS + 2 * ServiceLimiter.PRUNE_EVERY_MS);
        h.processElement(span("t1", "prod", "c"), 0);
        assertEquals(5, h.extractOutputValues().size());
    }
}
