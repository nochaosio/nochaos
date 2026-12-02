package io.nochaos.oop.stream.slo;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.List;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.streaming.util.KeyedOneInputStreamOperatorTestHarness;
import org.apache.flink.streaming.util.ProcessFunctionTestHarnesses;
import org.junit.jupiter.api.Test;

class SliAdmissionTest {
    static SliEvent ev(String tenant, String service, String op) {
        SliEvent e = new SliEvent();
        e.tenant = tenant;
        e.environment = "prod";
        e.service = service;
        e.operation = op;
        e.minute = 60_000;
        return e;
    }

    static KeyedOneInputStreamOperatorTestHarness<String, SliEvent, SliEvent> harness() throws Exception {
        var h = ProcessFunctionTestHarnesses.forKeyedProcessFunction(new SliAdmission(), (SliEvent e) -> e.tenant, Types.STRING);
        h.setProcessingTime(0);
        return h;
    }

    @Test
    void operationsBeyondTheBoundFoldIntoOther() throws Exception {
        try (var h = harness()) {
            for (int i = 0; i < SliAdmission.MAX_OPERATIONS + 5; i++) h.processElement(ev("t1", "api", "op" + i), 0);
            h.processElement(ev("t1", "api", "op0"), 0); // already admitted
            List<SliEvent> out = h.extractOutputValues();
            assertEquals(SliAdmission.MAX_OPERATIONS + 6, out.size());
            long other = out.stream().filter(e -> e.operation.equals(Sli.OTHER)).count();
            assertEquals(5, other);
            assertEquals("op0", out.get(out.size() - 1).operation);
            // Another tenant has its own bound.
            h.processElement(ev("t2", "api", "op999"), 0);
            assertEquals("op999", h.extractOutputValues().get(out.size()).operation);
        }
    }

    @Test
    void servicesBeyondTheBoundFoldIntoOther() throws Exception {
        try (var h = harness()) {
            for (int i = 0; i < SliAdmission.MAX_SERVICES + 3; i++) h.processElement(ev("t1", "svc" + i, "op"), 0);
            List<SliEvent> out = h.extractOutputValues();
            assertEquals(3, out.stream().filter(e -> e.service.equals(Sli.OTHER)).count());
            assertEquals("svc0", out.get(0).service);
        }
    }

    @Test
    void idleNamesFreeTheirSlot() throws Exception {
        try (var h = harness()) {
            for (int i = 0; i < SliAdmission.MAX_OPERATIONS; i++) h.processElement(ev("t1", "api", "op" + i), 0);
            h.processElement(ev("t1", "api", "late"), 0);
            assertEquals(Sli.OTHER, last(h).operation);
            // After the idle time the old operations are forgotten and a new one is admitted.
            h.setProcessingTime(SliAdmission.IDLE_MS + SliAdmission.CLEANUP_MS);
            h.processElement(ev("t1", "api", "late"), 0);
            assertEquals("late", last(h).operation);
        }
    }

    @Test
    void stateIsClearedWhenEverythingIsIdle() throws Exception {
        try (var h = harness()) {
            h.processElement(ev("t1", "api", "op"), 0);
            for (long t = SliAdmission.CLEANUP_MS; t <= SliAdmission.IDLE_MS + 2 * SliAdmission.CLEANUP_MS; t += SliAdmission.CLEANUP_MS) {
                h.setProcessingTime(t);
            }
            assertEquals(0, h.numKeyedStateEntries());
            assertEquals(0, h.numProcessingTimeTimers());
        }
    }

    static SliEvent last(KeyedOneInputStreamOperatorTestHarness<String, SliEvent, SliEvent> h) {
        List<SliEvent> out = h.extractOutputValues();
        return out.get(out.size() - 1);
    }
}
