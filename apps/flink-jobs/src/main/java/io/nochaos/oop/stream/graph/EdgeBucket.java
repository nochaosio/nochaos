package io.nochaos.oop.stream.graph;

import io.nochaos.oop.stream.common.LatencyHistogram;

/**
 * Totals of one edge in one minute (minute of the call start): one row of
 * service_graph_edges_minute. Values are absolute for the minute, so writing
 * the same bucket twice converges. A Flink POJO.
 */
public class EdgeBucket {
    public String tenant = "";
    public String environment = "";
    public String client = "";
    public String server = "";
    public String connectionType = "";
    /** Epoch ms, multiple of 60 000. */
    public long minute;
    public long calls;
    public long errors;
    /** Client-side durations (the caller's view, includes the network). */
    public LatencyHistogram clientHist = new LatencyHistogram();
    /** Server-side durations (the callee's own view); empty for database and virtual edges. */
    public LatencyHistogram serverHist = new LatencyHistogram();
    /** Changed since the last flush. */
    public boolean dirty;

    public EdgeBucket() {}

    public void add(ServiceEdge e) {
        calls++;
        if (e.failed) errors++;
        if (e.hasClientLatency) clientHist.add(e.clientLatencyMs);
        if (e.hasServerLatency) serverHist.add(e.serverLatencyMs);
        dirty = true;
    }

    public EdgeBucket copy() {
        EdgeBucket b = new EdgeBucket();
        b.tenant = tenant;
        b.environment = environment;
        b.client = client;
        b.server = server;
        b.connectionType = connectionType;
        b.minute = minute;
        b.calls = calls;
        b.errors = errors;
        b.clientHist = clientHist.copy();
        b.serverHist = serverHist.copy();
        b.dirty = dirty;
        return b;
    }
}
