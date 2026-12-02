package io.nochaos.oop.stream.logpatterns;

import java.time.Duration;
import org.apache.flink.api.common.functions.OpenContext;
import org.apache.flink.api.common.state.StateTtlConfig;
import org.apache.flink.api.common.state.ValueState;
import org.apache.flink.api.common.state.ValueStateDescriptor;
import org.apache.flink.metrics.Counter;
import org.apache.flink.streaming.api.functions.KeyedProcessFunction;
import org.apache.flink.util.Collector;
import org.apache.flink.util.OutputTag;

/**
 * Keyed by (tenant, environment, service): runs Drain on each masked line and
 * flushes absolute template snapshots every {@link Settings#flushMs} of
 * processing time, judging closed minutes for surges at the same time. Events
 * ("new", "surge") go to the {@link #EVENTS} side output. The state of a
 * service silent for {@link Settings#idleStateMs} expires (TTL).
 */
public class LogPatternFunction extends KeyedProcessFunction<String, LogLine, PatternSnapshot> {
    public static final OutputTag<PatternEvent> EVENTS = new OutputTag<>("log-pattern-events") {};

    private final Settings settings;
    private transient ValueState<ServicePatterns> state;
    private transient Counter created;
    private transient Counter news;
    private transient Counter surges;
    private transient Counter evicted;
    private transient Counter late;

    public LogPatternFunction(Settings settings) {
        this.settings = settings;
    }

    @Override
    public void open(OpenContext ctx) {
        var desc = new ValueStateDescriptor<>("service-patterns", ServicePatterns.class);
        desc.enableTimeToLive(StateTtlConfig.newBuilder(Duration.ofMillis(settings.idleStateMs))
                .setUpdateType(StateTtlConfig.UpdateType.OnCreateAndWrite)
                .setStateVisibility(StateTtlConfig.StateVisibility.NeverReturnExpired)
                .build());
        state = getRuntimeContext().getState(desc);
        var g = getRuntimeContext().getMetricGroup();
        created = g.counter("templatesCreated");
        news = g.counter("newTemplates");
        surges = g.counter("templateSurges");
        evicted = g.counter("templatesEvicted");
        late = g.counter("lateLines");
    }

    @Override
    public void processElement(LogLine line, Context ctx, Collector<PatternSnapshot> out) throws Exception {
        ServicePatterns sp = state.value();
        if (sp == null) sp = new ServicePatterns(line.tenant, line.environment, line.service);
        long[] before = counters(sp);
        sp.add(line, settings, e -> ctx.output(EVENTS, e), out::collect);
        report(before, sp);
        if (!sp.timer) {
            ctx.timerService().registerProcessingTimeTimer(ctx.timerService().currentProcessingTime() + settings.flushMs);
            sp.timer = true;
        }
        state.update(sp);
    }

    @Override
    public void onTimer(long ts, OnTimerContext ctx, Collector<PatternSnapshot> out) throws Exception {
        ServicePatterns sp = state.value();
        if (sp == null) return;
        long[] before = counters(sp);
        sp.flush(settings, e -> ctx.output(EVENTS, e), out::collect);
        report(before, sp);
        sp.timer = false;
        state.update(sp);
    }

    private static long[] counters(ServicePatterns sp) {
        return new long[] {sp.created, sp.news, sp.surges, sp.evicted, sp.late};
    }

    private void report(long[] b, ServicePatterns sp) {
        created.inc(sp.created - b[0]);
        news.inc(sp.news - b[1]);
        surges.inc(sp.surges - b[2]);
        evicted.inc(sp.evicted - b[3]);
        late.inc(sp.late - b[4]);
    }
}
