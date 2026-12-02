package io.nochaos.oop.stream.graph;

import io.nochaos.oop.stream.common.Keys;

/** One completed call between two nodes, the unit the minute aggregation counts. A Flink POJO. */
public class ServiceEdge {
    public String tenant = "";
    public String environment = "";
    public String client = "";
    public String server = "";
    public String connectionType = ConnectionType.RPC;
    public boolean failed;
    public double clientLatencyMs;
    public double serverLatencyMs;
    /** Presence comes from pairing, not from the duration: a span may take zero nanoseconds. */
    public boolean hasClientLatency;
    public boolean hasServerLatency;
    /** Call start, epoch ms; decides the minute bucket. */
    public long timestampMs;

    public ServiceEdge() {}

    /** Key of the aggregation operator: the caller within its tenant and environment. */
    public String callerKey() { return Keys.of(tenant, environment, client); }
}
