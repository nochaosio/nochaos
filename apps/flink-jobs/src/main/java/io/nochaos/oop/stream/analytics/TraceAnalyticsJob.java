package io.nochaos.oop.stream.analytics;

import io.nochaos.oop.stream.common.Jobs;
import io.nochaos.oop.stream.common.RawRecord;
import io.nochaos.oop.stream.common.SpanRecord;
import io.nochaos.oop.stream.common.Spans;
import io.nochaos.oop.stream.common.TelemetrySource;
import io.nochaos.oop.stream.deploy.DeployRegression;
import io.nochaos.oop.stream.graph.ServiceGraph;
import io.nochaos.oop.stream.patterns.FailurePatterns;
import io.nochaos.oop.stream.slo.SloIndicators;
import org.apache.flink.api.common.eventtime.WatermarkStrategy;
import org.apache.flink.api.common.functions.OpenContext;
import org.apache.flink.api.common.functions.RichFlatMapFunction;
import org.apache.flink.metrics.Counter;
import org.apache.flink.streaming.api.datastream.DataStream;
import org.apache.flink.util.Collector;

/**
 * trace-analytics: reads otlp.traces once, decodes every span with the
 * semantic conventions resolved ({@link SpanRecord}), and feeds the trace
 * modules: service graph, SLO indicators, deployment regression and failure
 * patterns. Every operator is keyed by tenant (and environment), so accounts
 * never share state, and every sink writes absolute values with upserts, so a
 * replay after a checkpoint restore converges to the same rows.
 */
public final class TraceAnalyticsJob {
    public static void main(String[] args) throws Exception {
        var env = Jobs.env();
        DataStream<SpanRecord> spans = env.fromSource(
                        TelemetrySource.build("oop-flink-trace-analytics", true, "otlp.traces"),
                        WatermarkStrategy.noWatermarks(), "otlp-traces")
                .flatMap(new Decode()).name("decode-spans").uid("decode-spans");
        ServiceGraph.attach(spans);
        SloIndicators.attach(spans);
        DeployRegression.attach(spans);
        FailurePatterns.attach(spans);
        env.execute("trace-analytics");
    }

    /** OTLP batch -> spans; counts what it drops instead of failing. */
    static final class Decode extends RichFlatMapFunction<RawRecord, SpanRecord> {
        private transient Counter dropped;
        private transient Counter malformed;

        @Override
        public void open(OpenContext ctx) {
            dropped = getRuntimeContext().getMetricGroup().counter("oopSpansDropped");
            malformed = getRuntimeContext().getMetricGroup().counter("oopBatchesMalformed");
        }

        @Override
        public void flatMap(RawRecord r, Collector<SpanRecord> out) {
            Spans.Stats st = Spans.decode(r, out::collect);
            dropped.inc(st.dropped());
            if (st.malformed()) malformed.inc();
        }
    }
}
