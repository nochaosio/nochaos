package io.nochaos.oop.stream.slo;

import static org.junit.jupiter.api.Assertions.assertTrue;

import io.nochaos.oop.stream.common.SpanRecord;
import java.util.HashSet;
import java.util.Set;
import org.apache.flink.streaming.api.environment.StreamExecutionEnvironment;
import org.apache.flink.streaming.api.graph.StreamNode;
import org.junit.jupiter.api.Test;

class SloIndicatorsTest {
    @Test
    void jobGraphBuildsWithStableUids() {
        var env = StreamExecutionEnvironment.getExecutionEnvironment();
        SloIndicators.attach(env.fromData(SliTest.span(SpanRecord.KIND_SERVER)));
        Set<String> uids = new HashSet<>();
        for (StreamNode n : env.getStreamGraph().getStreamNodes()) {
            if (n.getTransformationUID() != null) uids.add(n.getTransformationUID());
        }
        assertTrue(uids.containsAll(Set.of("slo-events", "slo-admission", "slo-sli-minutes", "postgres-slo-sli")), uids.toString());
    }
}
