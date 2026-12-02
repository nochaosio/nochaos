package io.nochaos.oop.stream.patterns;

import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.nochaos.oop.stream.common.SpanRecord;
import java.util.HashSet;
import java.util.Set;
import org.apache.flink.api.common.typeinfo.TypeInformation;
import org.apache.flink.api.java.typeutils.PojoTypeInfo;
import org.apache.flink.streaming.api.environment.StreamExecutionEnvironment;
import org.apache.flink.streaming.api.graph.StreamNode;
import org.junit.jupiter.api.Test;

class FailurePatternsTopologyTest {
    @Test
    void stateTypesArePojosNotKryo() {
        for (Class<?> c : new Class<?>[] {CallEvent.class, MinuteStats.class, OpStats.class, Series.class, Series.Point.class,
                Episode.class, Episode.Point.class, Hop.class, MinuteAggregator.Meta.class, MinuteAggregator.OpenMinute.class,
                MinuteAggregator.ParentTally.class, PatternDetector.Meta.class, PatternDetector.Neighbours.class}) {
            assertInstanceOf(PojoTypeInfo.class, TypeInformation.of(c), c.getSimpleName() + " must be a Flink POJO");
        }
    }

    @Test
    void everyStatefulOperatorAndTheSinkHaveStableUids() {
        var env = StreamExecutionEnvironment.getExecutionEnvironment();
        FailurePatterns.attach(env.fromData(new SpanRecord()));
        Set<String> uids = new HashSet<>();
        for (StreamNode n : env.getStreamGraph().getStreamNodes()) if (n.getTransformationUID() != null) uids.add(n.getTransformationUID());
        assertTrue(uids.containsAll(Set.of("patterns-calls", "patterns-minutes", "patterns-detect", "postgres-failure-patterns")), uids.toString());
    }
}
