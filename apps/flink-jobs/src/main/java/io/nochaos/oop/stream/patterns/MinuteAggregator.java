package io.nochaos.oop.stream.patterns;

import io.nochaos.oop.stream.common.Keys;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.apache.flink.api.common.functions.OpenContext;
import org.apache.flink.api.common.state.MapState;
import org.apache.flink.api.common.state.MapStateDescriptor;
import org.apache.flink.api.common.state.ValueState;
import org.apache.flink.api.common.state.ValueStateDescriptor;
import org.apache.flink.api.common.typeinfo.TypeInformation;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.metrics.Counter;
import org.apache.flink.streaming.api.functions.KeyedProcessFunction;
import org.apache.flink.util.Collector;

/**
 * Stage one: keyed by {@link CallEvent#seriesKey()} (a caller and one callee,
 * or a service's own requests), counts calls per minute of the span start
 * (event time) and 10 s slot, and groups the CLIENT attempts of each parent
 * span to see retries whatever the retry policy: sibling CLIENT spans under
 * one parent, to the same callee and operation, all failing but maybe the
 * last, are one request retried.
 *
 * <p>A minute is emitted once, final, when it is over by {@link #GRACE_MS}
 * and has been idle {@link #IDLE_MS} (or has been open {@link #MAX_OPEN_MS}),
 * so the detector sees each minute exactly once. Spans for a minute already
 * emitted are late: counted and dropped. State is bounded: at most
 * {@link #MAX_OPEN} open minutes, {@link #MAX_OPS} operations a minute (the
 * rest folded into {@link #OTHER_OP}) and {@link #MAX_PARENTS} tracked
 * parents; all of it is cleared once the series goes quiet.
 */
public class MinuteAggregator extends KeyedProcessFunction<String, CallEvent, MinuteStats> {
    public static final long TICK_MS = 5_000;
    public static final long GRACE_MS = 15_000;
    public static final long IDLE_MS = 5_000;
    public static final long MAX_OPEN_MS = 150_000;
    /** How long a quiet series remembers its last emitted minute, so late spans are still recognized as late. */
    public static final long LATE_KEEP_MS = 10 * 60_000;
    public static final int MAX_OPEN = 12;
    public static final int MAX_OPS = 64;
    public static final int MAX_PARENTS = 5_000;
    public static final String OTHER_OP = "(other operations)";

    /** Open minutes and bookkeeping of one series. A Flink POJO. */
    public static class Meta {
        public long flushed = Long.MIN_VALUE;
        public List<OpenMinute> open = new ArrayList<>();
        public int parents;
        public long timer;
        /** Processing time since which nothing is open, 0 while minutes are open. */
        public long idleSince;
    }

    /** A minute still accepting spans. */
    public static class OpenMinute {
        public long minute;
        public long firstTouch;
        public long lastTouch;
        public int ops;

        public OpenMinute() {}
    }

    /** Attempts of one parent span to one operation. */
    public static class ParentTally {
        public long minute;
        public String traceId = "";
        public String operation = "";
        public int attempts;
        public int failures;

        public ParentTally() {}
    }

    private transient ValueState<Meta> meta;
    private transient MapState<Long, MinuteStats> totals;
    private transient MapState<String, OpStats> ops;
    private transient MapState<String, ParentTally> parents;
    private transient Counter late;
    private transient Counter opOverflow;
    private transient Counter parentOverflow;

    @Override
    public void open(OpenContext ctx) {
        var rc = getRuntimeContext();
        meta = rc.getState(new ValueStateDescriptor<>("patterns-agg-meta", TypeInformation.of(Meta.class)));
        totals = rc.getMapState(new MapStateDescriptor<>("patterns-agg-totals", Types.LONG, TypeInformation.of(MinuteStats.class)));
        ops = rc.getMapState(new MapStateDescriptor<>("patterns-agg-ops", Types.STRING, TypeInformation.of(OpStats.class)));
        parents = rc.getMapState(new MapStateDescriptor<>("patterns-agg-parents", Types.STRING, TypeInformation.of(ParentTally.class)));
        late = rc.getMetricGroup().counter("oopPatternsLateSpans");
        opOverflow = rc.getMetricGroup().counter("oopPatternsOperationOverflow");
        parentOverflow = rc.getMetricGroup().counter("oopPatternsParentOverflow");
    }

    @Override
    public void processElement(CallEvent e, Context ctx, Collector<MinuteStats> out) throws Exception {
        long now = ctx.timerService().currentProcessingTime();
        long minute = Thresholds.minuteOf(e.startMs);
        Meta m = meta.value();
        if (m == null) m = new Meta();
        if (minute <= m.flushed) {
            late.inc();
            return;
        }
        OpenMinute om = find(m, minute);
        if (om == null) {
            if (m.open.size() >= MAX_OPEN) {
                OpenMinute oldest = m.open.get(0);
                if (minute < oldest.minute) {
                    late.inc();
                    return;
                }
                flush(m, oldest.minute, out);
            }
            om = new OpenMinute();
            om.minute = minute;
            om.firstTouch = now;
            insert(m, om);
        }
        om.lastTouch = now;

        MinuteStats t = totals.get(minute);
        if (t == null) {
            t = new MinuteStats();
            t.tenant = e.tenant;
            t.environment = e.environment;
            t.service = e.service;
            t.peer = e.peer;
            t.server = e.server;
            t.minute = minute;
        }
        int slot = (int) Math.min(Thresholds.SLOTS - 1, Math.floorMod(e.startMs, Thresholds.MINUTE_MS) / Thresholds.SLOT_MS);
        t.calls++;
        t.slotCalls[slot]++;
        t.durationSumMs += e.durationMs;
        if (e.error) {
            t.errors++;
            t.slotErrors[slot]++;
            if (t.errorTraces.size() < 5 && !e.traceId.isEmpty() && !t.errorTraces.contains(e.traceId)) t.errorTraces.add(e.traceId);
        }
        switch (e.breakerState) {
            case "open", "half_open" -> t.breakerOpen++;
            case "closed" -> t.breakerClosed++;
            default -> { }
        }
        totals.put(minute, t);

        if (!e.server) {
            String op = e.operation;
            String opKey = Keys.of(Long.toString(minute), op);
            OpStats os = ops.get(opKey);
            if (os == null) {
                if (om.ops >= MAX_OPS) {
                    opOverflow.inc();
                    op = OTHER_OP;
                    opKey = Keys.of(Long.toString(minute), op);
                    os = ops.get(opKey);
                }
                if (os == null) {
                    os = new OpStats(op);
                    om.ops++;
                }
            }
            os.calls++;
            if (e.error) os.errors++;
            if (e.resendCount > 0) os.resends++;
            ops.put(opKey, os);
            track(m, e, op, minute);
        }

        m.idleSince = 0;
        if (m.timer == 0 || m.timer > now + TICK_MS) {
            m.timer = now + TICK_MS;
            ctx.timerService().registerProcessingTimeTimer(m.timer);
        }
        meta.update(m);
    }

    /** Counts this attempt under its parent span (the request that made it). */
    private void track(Meta m, CallEvent e, String op, long minute) throws Exception {
        if (e.parentSpanId.isEmpty() || e.traceId.isEmpty()) return;
        String pk = Keys.of(e.traceId, e.parentSpanId, op);
        ParentTally p = parents.get(pk);
        if (p == null) {
            if (m.parents >= MAX_PARENTS) {
                parentOverflow.inc();
                return;
            }
            p = new ParentTally();
            p.minute = minute;
            p.traceId = e.traceId;
            p.operation = op;
            m.parents++;
        }
        p.attempts++;
        if (e.error) p.failures++;
        parents.put(pk, p);
    }

    @Override
    public void onTimer(long ts, OnTimerContext ctx, Collector<MinuteStats> out) throws Exception {
        Meta m = meta.value();
        if (m == null || (m.timer != 0 && ts < m.timer)) return; // superseded timer
        m.timer = 0;
        while (!m.open.isEmpty()) {
            OpenMinute om = m.open.get(0);
            boolean over = ts >= om.minute + Thresholds.MINUTE_MS + GRACE_MS;
            boolean settled = ts - om.lastTouch >= IDLE_MS || ts - om.firstTouch >= MAX_OPEN_MS;
            if (!over || !settled) break;
            flush(m, om.minute, out);
        }
        if (m.open.isEmpty()) {
            // Nothing open: the series is quiet. Keep only the last emitted
            // minute for a while (late spans stay late), then forget it.
            totals.clear();
            ops.clear();
            parents.clear();
            m.parents = 0;
            if (m.idleSince == 0) m.idleSince = ts;
            if (ts - m.idleSince >= LATE_KEEP_MS) {
                meta.clear();
                return;
            }
            m.timer = m.idleSince + LATE_KEEP_MS;
            ctx.timerService().registerProcessingTimeTimer(m.timer);
            meta.update(m);
            return;
        }
        m.timer = ts + TICK_MS;
        ctx.timerService().registerProcessingTimeTimer(m.timer);
        meta.update(m);
    }

    /** Emits the minute (and every older open one) with its parents folded in, and forgets it. */
    private void flush(Meta m, long minute, Collector<MinuteStats> out) throws Exception {
        List<Long> done = new ArrayList<>();
        for (OpenMinute om : m.open) if (om.minute <= minute) done.add(om.minute);
        if (done.isEmpty()) return;
        Map<Long, Map<String, OpStats>> byMinute = new HashMap<>();
        List<String> opKeys = new ArrayList<>();
        for (Map.Entry<String, OpStats> en : ops.entries()) {
            List<String> parts = Keys.split(en.getKey());
            long mm = Long.parseLong(parts.get(0));
            if (mm > minute) continue;
            byMinute.computeIfAbsent(mm, k -> new LinkedHashMap<>()).put(parts.get(1), en.getValue());
            opKeys.add(en.getKey());
        }
        List<String> parentKeys = new ArrayList<>();
        for (Map.Entry<String, ParentTally> en : parents.entries()) {
            ParentTally p = en.getValue();
            if (p.minute > minute) continue;
            var forMinute = byMinute.get(p.minute);
            OpStats os = forMinute == null ? null : forMinute.get(p.operation);
            if (os != null) os.addParent(p.attempts, p.failures, p.traceId);
            parentKeys.add(en.getKey());
        }
        for (long mm : done) {
            MinuteStats t = totals.get(mm);
            if (t != null) {
                var forMinute = byMinute.get(mm);
                if (forMinute != null) t.ops = new ArrayList<>(forMinute.values());
                out.collect(t);
                totals.remove(mm);
            }
        }
        for (String k : opKeys) ops.remove(k);
        for (String k : parentKeys) parents.remove(k);
        m.parents = Math.max(0, m.parents - parentKeys.size());
        m.open.removeIf(om -> om.minute <= minute);
        m.flushed = Math.max(m.flushed, minute);
    }

    private static OpenMinute find(Meta m, long minute) {
        for (OpenMinute om : m.open) if (om.minute == minute) return om;
        return null;
    }

    private static void insert(Meta m, OpenMinute om) {
        int i = 0;
        while (i < m.open.size() && m.open.get(i).minute < om.minute) i++;
        m.open.add(i, om);
    }
}
