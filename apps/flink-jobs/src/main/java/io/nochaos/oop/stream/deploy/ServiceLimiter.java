package io.nochaos.oop.stream.deploy;

import io.nochaos.oop.stream.common.Keys;
import io.nochaos.oop.stream.common.SpanRecord;
import java.util.Iterator;
import java.util.Map;
import org.apache.flink.api.common.functions.OpenContext;
import org.apache.flink.api.common.state.MapState;
import org.apache.flink.api.common.state.MapStateDescriptor;
import org.apache.flink.api.common.state.ValueState;
import org.apache.flink.api.common.state.ValueStateDescriptor;
import org.apache.flink.metrics.Counter;
import org.apache.flink.streaming.api.functions.KeyedProcessFunction;
import org.apache.flink.util.Collector;

/**
 * Keyed by tenant: admits at most {@link #MAX_SERVICES} (environment,
 * service) pairs per tenant into deployment tracking, so one account cannot
 * grow the tracker's state without bound (a service.name per pod, say).
 * Spans of services beyond the bound are counted and dropped; services idle
 * for a day free their slot.
 */
public class ServiceLimiter extends KeyedProcessFunction<String, SpanRecord, SpanRecord> {
    static final int MAX_SERVICES = 2000;
    static final long IDLE_MS = 24 * 60 * 60_000L;
    static final long PRUNE_EVERY_MS = 60 * 60_000L;
    static final long REFRESH_MS = 10 * 60_000L;

    private final int maxServices;

    public ServiceLimiter() { this(MAX_SERVICES); }

    ServiceLimiter(int maxServices) { this.maxServices = maxServices; }

    private transient MapState<String, Long> services;
    private transient ValueState<Integer> count;
    private transient ValueState<Long> pruneAt;
    private transient Counter overflow;

    @Override
    public void open(OpenContext ctx) {
        var rc = getRuntimeContext();
        services = rc.getMapState(new MapStateDescriptor<>("deploy-services", String.class, Long.class));
        count = rc.getState(new ValueStateDescriptor<>("deploy-services-count", Integer.class));
        pruneAt = rc.getState(new ValueStateDescriptor<>("deploy-services-prune", Long.class));
        overflow = rc.getMetricGroup().counter("oopDeployServicesOverflow");
    }

    @Override
    public void processElement(SpanRecord s, Context ctx, Collector<SpanRecord> out) throws Exception {
        long now = ctx.timerService().currentProcessingTime();
        String key = Keys.of(s.environment, s.service);
        Long seen = services.get(key);
        if (seen == null) {
            int n = count.value() == null ? 0 : count.value();
            if (n >= maxServices) {
                overflow.inc();
                return;
            }
            services.put(key, now);
            count.update(n + 1);
            if (pruneAt.value() == null) {
                long t = now + PRUNE_EVERY_MS;
                pruneAt.update(t);
                ctx.timerService().registerProcessingTimeTimer(t);
            }
        } else if (now - seen >= REFRESH_MS) {
            services.put(key, now);
        }
        out.collect(s);
    }

    @Override
    public void onTimer(long at, OnTimerContext ctx, Collector<SpanRecord> out) throws Exception {
        int n = 0;
        for (Iterator<Map.Entry<String, Long>> it = services.iterator(); it.hasNext(); ) {
            if (at - it.next().getValue() >= IDLE_MS) it.remove();
            else n++;
        }
        if (n == 0) {
            count.clear();
            pruneAt.clear();
            return;
        }
        count.update(n);
        long t = at + PRUNE_EVERY_MS;
        pruneAt.update(t);
        ctx.timerService().registerProcessingTimeTimer(t);
    }
}
