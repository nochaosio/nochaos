package io.nochaos.oop.stream.patterns;

import io.nochaos.oop.stream.common.Keys;
import io.nochaos.oop.stream.common.SpanRecord;
import org.apache.flink.api.common.functions.OpenContext;
import org.apache.flink.api.common.functions.RichFlatMapFunction;
import org.apache.flink.metrics.Counter;
import org.apache.flink.streaming.api.datastream.DataStream;
import org.apache.flink.util.Collector;

/**
 * Trace analytics module: failure patterns (retry storms, circuit breakers,
 * cascades), Watchdog style. Spans become calls ({@link CallEvent}), calls
 * are counted per series and minute ({@link MinuteAggregator}, keyed by
 * caller and callee or by service), and the final minutes of a whole
 * environment go through the detector ({@link PatternDetector}, keyed by
 * tenant and environment), which writes one row per episode into
 * failure_patterns (read by GET /api/failure-patterns).
 */
public final class FailurePatterns {
    private FailurePatterns() {}

    /** Adds this module's operators and sinks to the trace-analytics job. */
    public static void attach(DataStream<SpanRecord> spans) {
        spans.flatMap(new ToCalls()).name("patterns-calls").uid("patterns-calls")
                .keyBy(CallEvent::seriesKey)
                .process(new MinuteAggregator()).name("patterns-minutes").uid("patterns-minutes")
                .keyBy(m -> Keys.of(m.tenant, m.environment))
                .process(new PatternDetector()).name("patterns-detect").uid("patterns-detect")
                .sinkTo(new PatternSink()).name("postgres-failure-patterns").uid("postgres-failure-patterns");
    }

    /** Span -> call; counts the spans that are neither CLIENT calls to a known peer nor SERVER requests. */
    static final class ToCalls extends RichFlatMapFunction<SpanRecord, CallEvent> {
        private transient Counter ignored;

        @Override
        public void open(OpenContext ctx) {
            ignored = getRuntimeContext().getMetricGroup().counter("oopPatternsSpansIgnored");
        }

        @Override
        public void flatMap(SpanRecord s, Collector<CallEvent> out) {
            CallEvent e = CallEvent.of(s);
            if (e == null) ignored.inc();
            else out.collect(e);
        }
    }
}
