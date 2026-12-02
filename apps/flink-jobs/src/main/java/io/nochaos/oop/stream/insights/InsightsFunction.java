package io.nochaos.oop.stream.insights;

import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.HashMap;
import java.util.Map;
import org.apache.flink.api.common.functions.OpenContext;
import org.apache.flink.api.common.state.ValueState;
import org.apache.flink.api.common.state.ValueStateDescriptor;
import org.apache.flink.streaming.api.functions.KeyedProcessFunction;
import org.apache.flink.util.Collector;

/** Keyed by tenant: daily counters, HLL of traces and the set of services; flushes every 30 s. */
public class InsightsFunction extends KeyedProcessFunction<String, Observation, Snapshot> {
    static final long FLUSH_MS = 30_000;
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("yyyy-MM-dd").withZone(ZoneOffset.UTC);

    public static class State {
        public String day;
        public Hll traces = new Hll();
        public Map<String, Double> counters = new HashMap<>();
        public Map<String, Long> services = new HashMap<>();     // all services ever seen -> last seen
        public Map<String, Long> pending = new HashMap<>();      // seen since last flush
        public boolean timer;
    }

    private transient ValueState<State> state;

    @Override
    public void open(OpenContext ctx) {
        state = getRuntimeContext().getState(new ValueStateDescriptor<>("insights", State.class));
    }

    @Override
    public void processElement(Observation o, Context ctx, Collector<Snapshot> out) throws Exception {
        long now = ctx.timerService().currentProcessingTime();
        State s = state.value();
        if (s == null) s = new State();
        String day = DAY.format(Instant.ofEpochMilli(now));
        if (!day.equals(s.day)) {
            s.day = day;
            s.traces = new Hll();
            s.counters.clear();
        }
        switch (o.kind) {
            case "trace" -> s.traces.add(o.hash);
            case "spans" -> s.counters.merge("spans_today", (double) o.count, Double::sum);
            case "service" -> {
                s.services.put(o.key, now);
                s.pending.put(o.key, now);
            }
            case "log" -> s.counters.merge("logs_" + o.key, (double) o.count, Double::sum);
            case "event" -> {
                s.counters.merge("events_today", (double) o.count, Double::sum);
                s.counters.merge("event_type:" + o.key, (double) o.count, Double::sum);
            }
            default -> { }
        }
        if (!s.timer) {
            ctx.timerService().registerProcessingTimeTimer(now + FLUSH_MS);
            s.timer = true;
        }
        state.update(s);
    }

    @Override
    public void onTimer(long ts, OnTimerContext ctx, Collector<Snapshot> out) throws Exception {
        State s = state.value();
        if (s == null) return;
        Snapshot snap = new Snapshot();
        snap.tenant = ctx.getCurrentKey();
        snap.day = s.day;
        snap.values.putAll(s.counters);
        snap.values.put("traces_today", (double) s.traces.estimate());
        snap.values.put("services", (double) s.services.size());
        snap.servicesSeen.putAll(s.pending);
        s.pending.clear();
        s.timer = false;
        state.update(s);
        out.collect(snap);
    }
}
