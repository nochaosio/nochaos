package io.nochaos.oop.stream.graph;

import io.nochaos.oop.stream.common.SpanRecord;
import org.apache.flink.api.common.functions.OpenContext;
import org.apache.flink.api.common.functions.RichFlatMapFunction;
import org.apache.flink.metrics.Counter;
import org.apache.flink.streaming.api.datastream.DataStream;
import org.apache.flink.util.Collector;

/**
 * Trace analytics module: service graph. Spans become call halves, halves
 * are paired into edges (client/server, producer/consumer, database, virtual
 * peers, entry calls from users), and edges are counted per minute with
 * client-side and server-side latency histograms into
 * service_graph_edges_minute (read by GET /api/servicegraph).
 */
public final class ServiceGraph {
    private ServiceGraph() {}

    /** Adds this module's operators and sinks to the trace-analytics job. */
    public static void attach(DataStream<SpanRecord> spans) {
        spans.flatMap(new ToHalves()).name("graph-halves").uid("graph-halves")
                .keyBy(h -> h.pairKey)
                .process(new EdgePairingFunction()).name("graph-pairing").uid("graph-pairing")
                .keyBy(ServiceEdge::callerKey)
                .process(new EdgeMinuteFunction()).name("graph-edges-minute").uid("graph-edges-minute")
                .sinkTo(new EdgeSink()).name("postgres-graph-edges").uid("postgres-graph-edges");
    }

    /** Span -> call halves; counts the spans that take part in no call. */
    static final class ToHalves extends RichFlatMapFunction<SpanRecord, EdgeHalf> {
        private transient Counter ignored;

        @Override
        public void open(OpenContext ctx) {
            ignored = getRuntimeContext().getMetricGroup().counter("oopGraphSpansIgnored");
        }

        @Override
        public void flatMap(SpanRecord s, Collector<EdgeHalf> out) {
            if (Halves.from(s, out::collect) == 0) ignored.inc();
        }
    }
}
