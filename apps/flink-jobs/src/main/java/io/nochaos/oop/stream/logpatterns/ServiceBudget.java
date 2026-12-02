package io.nochaos.oop.stream.logpatterns;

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
 * Keyed by tenant: bounds the (environment, service) pairs a tenant gets Drain
 * state for. service.name is untrusted, so a tenant sending a new service
 * name per record would otherwise grow state without limit. Lines of services
 * past the budget are dropped and counted ({@code servicesOverBudget}); a
 * service unseen for two days frees its slot (daily processing-time sweep).
 */
public class ServiceBudget extends KeyedProcessFunction<String, LogLine, LogLine> {
    static final long DAY = 24 * 3600_000L;

    private final int max;
    private transient MapState<String, Long> seen; // Keys.of(env, service) -> day last seen
    private transient ValueState<Integer> size;
    private transient ValueState<Long> sweep;
    private transient Counter overBudget;

    public ServiceBudget(int max) {
        this.max = max;
    }

    @Override
    public void open(OpenContext ctx) {
        seen = getRuntimeContext().getMapState(new MapStateDescriptor<>("services", String.class, Long.class));
        size = getRuntimeContext().getState(new ValueStateDescriptor<>("size", Integer.class));
        sweep = getRuntimeContext().getState(new ValueStateDescriptor<>("sweep", Long.class));
        overBudget = getRuntimeContext().getMetricGroup().counter("servicesOverBudget");
    }

    @Override
    public void processElement(LogLine line, Context ctx, Collector<LogLine> out) throws Exception {
        long now = ctx.timerService().currentProcessingTime();
        long day = now / DAY;
        String key = Keys.of(line.environment, line.service);
        Long last = seen.get(key);
        if (last == null) {
            int n = size.value() == null ? 0 : size.value();
            if (n >= max) {
                overBudget.inc();
                return;
            }
            seen.put(key, day);
            size.update(n + 1);
            if (sweep.value() == null) {
                long at = (day + 1) * DAY;
                ctx.timerService().registerProcessingTimeTimer(at);
                sweep.update(at);
            }
        } else if (last != day) {
            seen.put(key, day);
        }
        out.collect(line);
    }

    @Override
    public void onTimer(long ts, OnTimerContext ctx, Collector<LogLine> out) throws Exception {
        long today = ts / DAY;
        List<String> stale = new ArrayList<>();
        int n = 0;
        for (Map.Entry<String, Long> e : seen.entries()) {
            if (e.getValue() < today - 2) stale.add(e.getKey());
            else n++;
        }
        for (String k : stale) seen.remove(k);
        if (n == 0) {
            size.clear();
            sweep.clear();
            return;
        }
        size.update(n);
        long at = (today + 1) * DAY;
        ctx.timerService().registerProcessingTimeTimer(at);
        sweep.update(at);
    }
}
