package io.nochaos.oop.stream.insights;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.apache.flink.api.common.functions.OpenContext;
import org.apache.flink.api.common.state.ValueState;
import org.apache.flink.api.common.state.ValueStateDescriptor;
import org.apache.flink.streaming.api.functions.KeyedProcessFunction;
import org.apache.flink.util.Collector;

/**
 * Keyed by tenant|fingerprint: total count, first/last seen, per-minute
 * counts and a few sample traces. Flushes absolute values every 30 s, so a
 * replay after a restore rewrites the same rows.
 */
public class ErrorGroupFunction extends KeyedProcessFunction<String, ErrorSample, ErrorGroupFunction.Group> {
    static final long FLUSH_MS = 30_000;

    public static class Group {
        public ErrorSample last;
        public long firstSeen;
        public long lastSeen;
        public long total;
        public Map<Long, Long> minutes = new HashMap<>(); // minute (epoch ms) -> count, only dirty ones
        public List<String> samples = new ArrayList<>();
        public boolean timer;
    }

    private transient ValueState<Group> state;

    @Override
    public void open(OpenContext ctx) {
        state = getRuntimeContext().getState(new ValueStateDescriptor<>("error-group", Group.class));
    }

    @Override
    public void processElement(ErrorSample e, Context ctx, Collector<Group> out) throws Exception {
        Group g = state.value();
        if (g == null) {
            g = new Group();
            g.firstSeen = e.timestamp;
        }
        g.last = e;
        g.total++;
        g.firstSeen = Math.min(g.firstSeen, e.timestamp);
        g.lastSeen = Math.max(g.lastSeen, e.timestamp);
        long minute = e.timestamp - (e.timestamp % 60_000);
        g.minutes.merge(minute, 1L, Long::sum);
        if (!g.samples.contains(e.traceId)) {
            g.samples.add(0, e.traceId);
            if (g.samples.size() > 5) g.samples.remove(5);
        }
        if (!g.timer) {
            ctx.timerService().registerProcessingTimeTimer(ctx.timerService().currentProcessingTime() + FLUSH_MS);
            g.timer = true;
        }
        state.update(g);
    }

    @Override
    public void onTimer(long ts, OnTimerContext ctx, Collector<Group> out) throws Exception {
        Group g = state.value();
        if (g == null) return;
        Group snap = new Group();
        snap.last = g.last;
        snap.firstSeen = g.firstSeen;
        snap.lastSeen = g.lastSeen;
        snap.total = g.total;
        snap.minutes = new HashMap<>(g.minutes);
        snap.samples = new ArrayList<>(g.samples);
        out.collect(snap);
        // Keep only the current minute in state: older minutes are final once written.
        long current = ts - (ts % 60_000);
        g.minutes.keySet().removeIf(m -> m < current - 60_000);
        g.timer = false;
        state.update(g);
    }
}
