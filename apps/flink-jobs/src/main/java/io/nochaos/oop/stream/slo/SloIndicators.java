package io.nochaos.oop.stream.slo;

import io.nochaos.oop.stream.common.Keys;
import io.nochaos.oop.stream.common.SpanRecord;
import org.apache.flink.streaming.api.datastream.DataStream;
import org.apache.flink.util.Collector;

/**
 * Trace analytics module: SLO indicators. Server and consumer spans (the
 * entry points of a service, see {@link Sli}) are counted per tenant,
 * environment, service, operation and event-time minute: total, bad events
 * and a latency histogram, plus an all-operations row per service. The rows
 * land in slo_sli_minute; the API evaluates any SLO definition (availability
 * or latency, any objective and window) over them, so SLOs are edited in the
 * portal without touching the job.
 */
public final class SloIndicators {
    private SloIndicators() {}

    /** Adds this module's operators and sinks to the trace-analytics job. */
    public static void attach(DataStream<SpanRecord> spans) {
        spans.flatMap((SpanRecord s, Collector<SliEvent> out) -> {
                    SliEvent e = Sli.event(s);
                    if (e != null) out.collect(e);
                })
                .returns(SliEvent.class).name("slo-events").uid("slo-events")
                .keyBy(e -> e.tenant)
                .process(new SliAdmission()).name("slo-admission").uid("slo-admission")
                .keyBy(e -> Keys.of(e.tenant, e.environment, e.service))
                .process(new SliAggregator()).name("slo-sli-minutes").uid("slo-sli-minutes")
                .sinkTo(new SliSink()).name("postgres-slo-sli").uid("postgres-slo-sli");
    }
}
