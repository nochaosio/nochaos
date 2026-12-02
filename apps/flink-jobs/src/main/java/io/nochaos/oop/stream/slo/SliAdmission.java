package io.nochaos.oop.stream.slo;

import io.nochaos.oop.stream.common.Keys;
import java.util.ArrayList;
import java.util.List;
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
 * Keyed by tenant: bounds the cardinality a tenant can create before the
 * aggregation. Service and operation names come from customer telemetry, so
 * at most {@link #MAX_SERVICES} services (per tenant, across environments)
 * and {@link #MAX_OPERATIONS} operations per service are tracked; the rest
 * are folded into {@link Sli#OTHER} and counted in a metric. Names not seen
 * for {@link #IDLE_MS} (processing time) free their slot.
 */
public class SliAdmission extends KeyedProcessFunction<String, SliEvent, SliEvent> {
    static final int MAX_SERVICES = 1000;
    static final int MAX_OPERATIONS = 200;
    static final long IDLE_MS = 60 * 60_000L;
    static final long CLEANUP_MS = 10 * 60_000L;
    /** lastSeen is rewritten at most this often per operation (one state write per span is wasteful). */
    static final long TOUCH_MS = 60_000L;

    /** Keys.of(environment, service, operation) -> last seen (processing time). */
    private transient MapState<String, Long> operations;
    /** Keys.of(environment, service) -> operations admitted for it. */
    private transient MapState<String, Integer> services;
    private transient ValueState<Integer> serviceCount;
    private transient ValueState<Long> cleanup;
    private transient Counter servicesOverflow;
    private transient Counter operationsOverflow;

    @Override
    public void open(OpenContext ctx) {
        operations = getRuntimeContext().getMapState(new MapStateDescriptor<>("slo-admitted-ops", String.class, Long.class));
        services = getRuntimeContext().getMapState(new MapStateDescriptor<>("slo-admitted-services", String.class, Integer.class));
        serviceCount = getRuntimeContext().getState(new ValueStateDescriptor<>("slo-service-count", Integer.class));
        cleanup = getRuntimeContext().getState(new ValueStateDescriptor<>("slo-admission-cleanup", Long.class));
        servicesOverflow = getRuntimeContext().getMetricGroup().counter("oopSloServicesOverflow");
        operationsOverflow = getRuntimeContext().getMetricGroup().counter("oopSloOperationsOverflow");
    }

    @Override
    public void processElement(SliEvent e, Context ctx, Collector<SliEvent> out) throws Exception {
        long now = ctx.timerService().currentProcessingTime();
        String svc = Keys.of(e.environment, e.service);
        Integer ops = services.get(svc);
        if (ops == null) {
            int n = serviceCount.value() == null ? 0 : serviceCount.value();
            if (n >= MAX_SERVICES && !Sli.OTHER.equals(e.service)) {
                servicesOverflow.inc();
                e.service = Sli.OTHER;
                svc = Keys.of(e.environment, e.service);
                ops = services.get(svc);
            }
            if (ops == null) {
                ops = 0;
                services.put(svc, 0);
                serviceCount.update(n + 1); // the overflow service may take one slot past the bound
            }
        }
        String opKey = Keys.of(e.environment, e.service, e.operation);
        Long seen = operations.get(opKey);
        if (seen == null) {
            if (ops >= MAX_OPERATIONS) {
                operationsOverflow.inc();
                e.operation = Sli.OTHER;
            } else {
                operations.put(opKey, now);
                services.put(svc, ops + 1);
            }
        } else if (now - seen >= TOUCH_MS) {
            operations.put(opKey, now);
        }
        if (cleanup.value() == null) {
            long at = now + CLEANUP_MS;
            ctx.timerService().registerProcessingTimeTimer(at);
            cleanup.update(at);
        }
        out.collect(e);
    }

    @Override
    public void onTimer(long ts, OnTimerContext ctx, Collector<SliEvent> out) throws Exception {
        List<String> idle = new ArrayList<>();
        for (Map.Entry<String, Long> en : operations.entries()) {
            if (ts - en.getValue() >= IDLE_MS) idle.add(en.getKey());
        }
        for (String k : idle) {
            operations.remove(k);
            List<String> parts = Keys.split(k);
            String svc = Keys.of(parts.get(0), parts.get(1));
            Integer n = services.get(svc);
            if (n != null) services.put(svc, n - 1);
        }
        List<String> empty = new ArrayList<>();
        for (Map.Entry<String, Integer> en : services.entries()) {
            if (en.getValue() <= 0) empty.add(en.getKey());
        }
        int count = serviceCount.value() == null ? 0 : serviceCount.value();
        for (String k : empty) {
            services.remove(k);
            count--;
        }
        if (services.isEmpty()) {
            operations.clear();
            serviceCount.clear();
            cleanup.clear();
            return;
        }
        serviceCount.update(Math.max(0, count));
        long at = ts + CLEANUP_MS;
        ctx.timerService().registerProcessingTimeTimer(at);
        cleanup.update(at);
    }
}
