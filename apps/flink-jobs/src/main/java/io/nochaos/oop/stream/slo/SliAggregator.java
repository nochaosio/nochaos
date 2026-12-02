package io.nochaos.oop.stream.slo;

import io.nochaos.oop.stream.common.Keys;
import io.nochaos.oop.stream.common.LatencyHistogram;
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
 * Keyed by (tenant, environment, service): per event-time minute and
 * operation, the total, the bad events and the latency histogram, plus the
 * all-operations row {@link Sli#ALL}. Every {@link #FLUSH_MS} the minutes that
 * changed are emitted with their absolute counts (the sink upserts them, so a
 * replay rewrites the same rows).
 *
 * <p>Lateness is bounded per key: the clock is the latest minute this service
 * has sent, a minute is kept {@link #RETAIN_MS} behind it and then dropped;
 * spans older than that are counted in a metric and ignored. A service that
 * sends nothing for {@link #IDLE_MS} of processing time loses its state.
 */
public class SliAggregator extends KeyedProcessFunction<String, SliEvent, SliRow.Batch> {
    static final long FLUSH_MS = 30_000L;
    static final long RETAIN_MS = 10 * Sli.MINUTE_MS;
    static final long IDLE_MS = 10 * 60_000L;
    static final int BUCKETS = LatencyHistogram.BOUNDS_MS.length + 1;

    /** Counts of one minute and operation. A Flink POJO. */
    public static class Agg {
        public long total;
        public long errors;
        public long[] hist = new long[BUCKETS];
        public boolean dirty;

        public Agg() {}
    }

    /** Clock and timer of one service. A Flink POJO. */
    public static class Meta {
        /** Latest event-time minute seen (epoch ms). */
        public long clock;
        /** Processing time of the latest event. */
        public long lastEvent;
        /** Registered flush timer, 0 when none. */
        public long timer;

        public Meta() {}
    }

    /** Keys.of(minute, operation) -> counts. */
    private transient MapState<String, Agg> aggs;
    private transient ValueState<Meta> meta;
    private transient Counter late;

    @Override
    public void open(OpenContext ctx) {
        aggs = getRuntimeContext().getMapState(new MapStateDescriptor<>("slo-sli-minutes", String.class, Agg.class));
        meta = getRuntimeContext().getState(new ValueStateDescriptor<>("slo-sli-meta", Meta.class));
        late = getRuntimeContext().getMetricGroup().counter("oopSloLateSpans");
    }

    @Override
    public void processElement(SliEvent e, Context ctx, Collector<SliRow.Batch> out) throws Exception {
        Meta m = meta.value();
        if (m == null) m = new Meta();
        if (m.clock > 0 && e.minute < m.clock - RETAIN_MS) {
            late.inc();
            return;
        }
        m.clock = Math.max(m.clock, e.minute);
        add(Keys.of(Long.toString(e.minute), e.operation), e);
        add(Keys.of(Long.toString(e.minute), Sli.ALL), e);
        long now = ctx.timerService().currentProcessingTime();
        m.lastEvent = now;
        if (m.timer == 0) {
            m.timer = now + FLUSH_MS;
            ctx.timerService().registerProcessingTimeTimer(m.timer);
        }
        meta.update(m);
    }

    private void add(String key, SliEvent e) throws Exception {
        Agg a = aggs.get(key);
        if (a == null) a = new Agg();
        a.total++;
        if (e.bad) a.errors++;
        a.hist[LatencyHistogram.bucketOf(!(e.durationMs >= 0) || Double.isInfinite(e.durationMs) ? 0 : e.durationMs)]++;
        a.dirty = true;
        aggs.put(key, a);
    }

    @Override
    public void onTimer(long ts, OnTimerContext ctx, Collector<SliRow.Batch> out) throws Exception {
        Meta m = meta.value();
        if (m == null) return;
        List<String> parts = Keys.split(ctx.getCurrentKey());
        long cutoff = m.clock - RETAIN_MS;
        SliRow.Batch batch = new SliRow.Batch();
        List<String> evict = new ArrayList<>();
        List<Map.Entry<String, Agg>> written = new ArrayList<>();
        for (Map.Entry<String, Agg> en : aggs.entries()) {
            List<String> k = Keys.split(en.getKey());
            long minute = Long.parseLong(k.get(0));
            Agg a = en.getValue();
            if (a.dirty) {
                SliRow r = new SliRow();
                r.tenant = parts.get(0);
                r.environment = parts.get(1);
                r.service = parts.get(2);
                r.operation = k.get(1);
                r.minute = minute;
                r.total = a.total;
                r.errors = a.errors;
                r.hist = a.hist.clone();
                batch.rows.add(r);
                written.add(en);
            }
            if (minute < cutoff) evict.add(en.getKey());
        }
        for (Map.Entry<String, Agg> en : written) {
            Agg a = en.getValue();
            a.dirty = false;
            aggs.put(en.getKey(), a);
        }
        for (String k : evict) aggs.remove(k);
        if (!batch.rows.isEmpty()) out.collect(batch);
        if (ts - m.lastEvent >= IDLE_MS) {
            aggs.clear();
            meta.clear();
            return;
        }
        m.timer = ts + FLUSH_MS;
        ctx.timerService().registerProcessingTimeTimer(m.timer);
        meta.update(m);
    }
}
