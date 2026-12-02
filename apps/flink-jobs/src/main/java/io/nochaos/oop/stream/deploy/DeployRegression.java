package io.nochaos.oop.stream.deploy;

import io.nochaos.oop.stream.common.SpanRecord;
import org.apache.flink.streaming.api.datastream.DataStream;

/**
 * Trace analytics module: deployment tracking and regression verdicts. A new
 * service.version of a service is a deployment; its operations are compared
 * with the previous version (baseline before the deploy and concurrent
 * traffic during the rollout, kept separate) and judged at 5, 15 and 30
 * minutes ({@link Verdicts}). Writes the deployments and deployment_operations
 * tables.
 */
public final class DeployRegression {
    private DeployRegression() {}

    /** Adds this module's operators and sinks to the trace-analytics job. */
    public static void attach(DataStream<SpanRecord> spans) {
        spans.filter(s -> s.isServerSide() && !s.serviceVersion.isEmpty())
                .name("deploy-server-spans").uid("deploy-server-spans")
                .keyBy(s -> s.tenant)
                .process(new ServiceLimiter()).name("deploy-service-limit").uid("deploy-service-limit")
                .keyBy(SpanRecord::serviceKey)
                .process(new DeployTracker()).name("deploy-tracker").uid("deploy-tracker")
                .sinkTo(new DeploymentSink()).name("postgres-deployments").uid("postgres-deployments");
    }
}
