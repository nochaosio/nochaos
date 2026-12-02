package io.nochaos.oop.stream.schema;

import io.nochaos.oop.stream.common.Keys;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.apache.flink.api.common.functions.OpenContext;
import org.apache.flink.api.common.state.MapState;
import org.apache.flink.api.common.state.MapStateDescriptor;
import org.apache.flink.api.common.state.ValueState;
import org.apache.flink.api.common.state.ValueStateDescriptor;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.metrics.Counter;
import org.apache.flink.streaming.api.functions.KeyedProcessFunction;
import org.apache.flink.util.Collector;

/**
 * Keyed by (tenant, environment, service): admits at most {@link #MAX_SUBJECTS}
 * subjects (span operations, metrics and log scopes together) per service, so
 * a service that puts ids in span or metric names cannot grow the schema
 * state without bound. Observations of other subjects are dropped, counted
 * (Flink metric oopSchemaSubjectsOverflow) and reported once as a
 * limit_reached change. Subjects idle for a day are forgotten.
 */
public class SubjectGate extends KeyedProcessFunction<String, Observation, Observation> {
    static final int MAX_SUBJECTS = 300;
    static final long IDLE_MS = 24 * 3600_000L;
    static final long SWEEP_MS = 3600_000L;
    /** Refresh a subject's last-seen at most this often (one state write per minute, not per batch). */
    static final long TOUCH_MS = 60_000L;

    /** Per-service bookkeeping. A POJO. */
    public static class Meta {
        public int subjects;
        public long overflow;
        public boolean limitReported;
        public long sweepAt;

        public Meta() {}
    }

    private transient MapState<String, Long> seen; // Keys.of(signal, subject) -> processing time last seen
    private transient ValueState<Meta> meta;
    private transient Counter overflow;

    @Override
    public void open(OpenContext ctx) {
        seen = getRuntimeContext().getMapState(new MapStateDescriptor<>("subjects", Types.STRING, Types.LONG));
        meta = getRuntimeContext().getState(new ValueStateDescriptor<>("meta", Meta.class));
        overflow = getRuntimeContext().getMetricGroup().counter("oopSchemaSubjectsOverflow");
    }

    @Override
    public void processElement(Observation o, Context ctx, Collector<Observation> out) throws Exception {
        long now = ctx.timerService().currentProcessingTime();
        Meta m = meta.value();
        if (m == null) m = new Meta();
        if (m.sweepAt == 0) {
            m.sweepAt = now + SWEEP_MS;
            ctx.timerService().registerProcessingTimeTimer(m.sweepAt);
        }
        String k = Keys.of(o.signal, o.subject);
        Long last = seen.get(k);
        if (last == null) {
            if (m.subjects >= MAX_SUBJECTS) {
                m.overflow++;
                overflow.inc();
                if (!m.limitReported) {
                    m.limitReported = true;
                    ctx.output(SchemaDriftJob.CHANGES, SchemaChange.of(o.tenant, o.environment, o.service, "", "",
                            SchemaChange.LIMIT_REACHED, "", "", "", MAX_SUBJECTS + " subjects per service",
                            o.minute, o.minute + 60_000L));
                }
                meta.update(m);
                return;
            }
            m.subjects++;
            seen.put(k, now);
        } else if (now - last >= TOUCH_MS) {
            seen.put(k, now);
        }
        meta.update(m);
        out.collect(o);
    }

    @Override
    public void onTimer(long ts, OnTimerContext ctx, Collector<Observation> out) throws Exception {
        Meta m = meta.value();
        if (m == null) return;
        List<String> idle = new ArrayList<>();
        int live = 0;
        for (Map.Entry<String, Long> e : seen.entries()) {
            if (ts - e.getValue() >= IDLE_MS) idle.add(e.getKey());
            else live++;
        }
        for (String k : idle) seen.remove(k);
        if (live == 0) {
            seen.clear();
            meta.clear();
            return;
        }
        m.subjects = live;
        if (live < MAX_SUBJECTS) m.limitReported = false; // may be reported again if it fills up again
        m.sweepAt = ts + SWEEP_MS;
        ctx.timerService().registerProcessingTimeTimer(m.sweepAt);
        meta.update(m);
    }
}
