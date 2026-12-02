package io.nochaos.oop.stream.graph;

import io.nochaos.oop.stream.common.Keys;
import java.util.ArrayList;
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
 * Aggregates calls per (tenant, environment, client, server, connection type,
 * minute of the call start). Keyed by the caller ({@link ServiceEdge#callerKey}),
 * which spreads a tenant over its services and bounds what one caller can
 * create: at most {@code maxTargets} distinct (server, type) targets, the rest
 * is counted and dropped (a client fanning out to raw IP addresses must not
 * grow state without limit).
 *
 * <p>Every {@link #FLUSH_MS} the changed buckets are emitted with their
 * absolute values. Buckets stay in state {@link #KEEP_MS} after their minute,
 * then they are final; a call for an older minute is late, counted and
 * dropped, so a bucket that was evicted is never written again with a
 * partial count.
 */
public class EdgeMinuteFunction extends KeyedProcessFunction<String, ServiceEdge, EdgeBucket> {
    public static final long MINUTE_MS = 60_000;
    public static final long FLUSH_MS = 30_000;
    public static final long KEEP_MS = 10 * MINUTE_MS;
    public static final int DEFAULT_MAX_TARGETS = 500;

    private final int maxTargets;

    private transient MapState<String, EdgeBucket> buckets;
    /** Keys.of(server, type) -> latest minute seen. */
    private transient MapState<String, Long> targets;
    private transient ValueState<Integer> targetCount;
    private transient ValueState<Long> nextFlush;
    private transient Counter late;
    private transient Counter overflow;

    public EdgeMinuteFunction() {
        this(DEFAULT_MAX_TARGETS);
    }

    public EdgeMinuteFunction(int maxTargets) {
        if (maxTargets <= 0) throw new IllegalArgumentException("maxTargets must be positive");
        this.maxTargets = maxTargets;
    }

    @Override
    public void open(OpenContext ctx) {
        var rc = getRuntimeContext();
        buckets = rc.getMapState(new MapStateDescriptor<>("edge-buckets", Types.STRING, TypeInformation.of(EdgeBucket.class)));
        targets = rc.getMapState(new MapStateDescriptor<>("edge-targets", Types.STRING, Types.LONG));
        targetCount = rc.getState(new ValueStateDescriptor<>("edge-target-count", Types.INT));
        nextFlush = rc.getState(new ValueStateDescriptor<>("edge-next-flush", Types.LONG));
        late = rc.getMetricGroup().counter("oopGraphLateCalls");
        overflow = rc.getMetricGroup().counter("oopGraphEdgeOverflow");
    }

    static long minuteOf(long ms) {
        return ms - Math.floorMod(ms, MINUTE_MS);
    }

    @Override
    public void processElement(ServiceEdge e, Context ctx, Collector<EdgeBucket> out) throws Exception {
        long now = ctx.timerService().currentProcessingTime();
        long minute = minuteOf(e.timestampMs);
        if (minute < minuteOf(now) - KEEP_MS) {
            late.inc();
            return;
        }
        String target = Keys.of(e.server, e.connectionType);
        Long seen = targets.get(target);
        if (seen == null) {
            int n = targetCount.value() == null ? 0 : targetCount.value();
            if (n >= maxTargets) {
                overflow.inc();
                return;
            }
            targetCount.update(n + 1);
        }
        targets.put(target, seen == null ? minute : Math.max(seen, minute));
        String key = Keys.of(e.server, e.connectionType, Long.toString(minute));
        EdgeBucket b = buckets.get(key);
        if (b == null) {
            b = new EdgeBucket();
            b.tenant = e.tenant;
            b.environment = e.environment;
            b.client = e.client;
            b.server = e.server;
            b.connectionType = e.connectionType;
            b.minute = minute;
        }
        b.add(e);
        buckets.put(key, b);
        if (nextFlush.value() == null) {
            long at = now + FLUSH_MS;
            nextFlush.update(at);
            ctx.timerService().registerProcessingTimeTimer(at);
        }
    }

    @Override
    public void onTimer(long ts, OnTimerContext ctx, Collector<EdgeBucket> out) throws Exception {
        nextFlush.clear();
        long cutoff = minuteOf(ts) - KEEP_MS;
        List<String> evict = new ArrayList<>();
        List<Map.Entry<String, EdgeBucket>> flushed = new ArrayList<>();
        for (Map.Entry<String, EdgeBucket> en : buckets.entries()) {
            EdgeBucket b = en.getValue();
            if (b.dirty) {
                out.collect(b.copy());
                b.dirty = false;
                flushed.add(Map.entry(en.getKey(), b));
            }
            if (b.minute < cutoff) evict.add(en.getKey());
        }
        for (var en : flushed) buckets.put(en.getKey(), en.getValue());
        for (String k : evict) buckets.remove(k);

        List<String> gone = new ArrayList<>();
        for (Map.Entry<String, Long> en : targets.entries()) if (en.getValue() < cutoff) gone.add(en.getKey());
        for (String k : gone) targets.remove(k);
        int n = (targetCount.value() == null ? 0 : targetCount.value()) - gone.size();
        if (n <= 0) targetCount.clear();
        else targetCount.update(n);

        if (!buckets.isEmpty()) {
            long at = ts + FLUSH_MS;
            nextFlush.update(at);
            ctx.timerService().registerProcessingTimeTimer(at);
        }
    }
}
