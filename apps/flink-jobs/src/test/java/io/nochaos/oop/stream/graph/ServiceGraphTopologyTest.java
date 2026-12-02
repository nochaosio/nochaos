package io.nochaos.oop.stream.graph;

import static org.junit.jupiter.api.Assertions.*;

import io.nochaos.oop.stream.common.SpanRecord;
import java.util.HashSet;
import java.util.Set;
import org.apache.flink.api.common.typeinfo.TypeInformation;
import org.apache.flink.api.java.typeutils.PojoTypeInfo;
import org.apache.flink.streaming.api.environment.StreamExecutionEnvironment;
import org.apache.flink.streaming.api.graph.StreamNode;
import org.junit.jupiter.api.Test;

class ServiceGraphTopologyTest {
    @Test
    void stateTypesArePojosNotKryo() {
        for (Class<?> c : new Class<?>[] {EdgeHalf.class, PendingEdge.class, ServiceEdge.class, EdgeBucket.class}) {
            assertInstanceOf(PojoTypeInfo.class, TypeInformation.of(c), c.getSimpleName() + " must be a Flink POJO");
        }
    }

    @Test
    void everyStatefulOperatorAndTheSinkHaveStableUids() {
        var env = StreamExecutionEnvironment.getExecutionEnvironment();
        ServiceGraph.attach(env.fromData(new SpanRecord()));
        Set<String> uids = new HashSet<>();
        for (StreamNode n : env.getStreamGraph().getStreamNodes()) if (n.getTransformationUID() != null) uids.add(n.getTransformationUID());
        assertTrue(uids.containsAll(Set.of("graph-halves", "graph-pairing", "graph-edges-minute", "postgres-graph-edges")), uids.toString());
    }
}
