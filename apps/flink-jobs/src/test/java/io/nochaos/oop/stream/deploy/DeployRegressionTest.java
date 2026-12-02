package io.nochaos.oop.stream.deploy;

import static org.junit.jupiter.api.Assertions.*;

import io.nochaos.oop.stream.common.SpanRecord;
import org.apache.flink.streaming.api.environment.StreamExecutionEnvironment;
import org.junit.jupiter.api.Test;

class DeployRegressionTest {
    @Test
    void theJobGraphBuildsWithStableUids() {
        var env = StreamExecutionEnvironment.getExecutionEnvironment();
        DeployRegression.attach(env.fromData(new SpanRecord()));
        var graph = env.getStreamGraph();
        var uids = graph.getStreamNodes().stream().map(n -> n.getTransformationUID()).toList();
        for (String uid : new String[] {"deploy-server-spans", "deploy-service-limit", "deploy-tracker", "postgres-deployments"}) {
            assertTrue(uids.stream().anyMatch(u -> u != null && u.startsWith(uid)), uid + " in " + uids);
        }
    }
}
