package io.nochaos.oop.stream.schema;

import org.apache.flink.api.common.functions.OpenContext;
import org.apache.flink.api.common.state.ValueState;
import org.apache.flink.api.common.state.ValueStateDescriptor;
import org.apache.flink.metrics.Counter;
import org.apache.flink.streaming.api.functions.KeyedProcessFunction;
import org.apache.flink.util.Collector;

/**
 * Keyed by (tenant, environment, service, signal, subject): keeps the
 * {@link SubjectSchema} in state, sends its changes to the side output
 * {@link SchemaDriftJob#CHANGES} as they are judged, and the current schema
 * every {@link #FLUSH_MS} of processing time while records arrive. A subject
 * idle for {@link #IDLE_MS} is forgotten (its rows expire by retention).
 */
public class SchemaLearner extends KeyedProcessFunction<String, Observation, AttributeSnapshot> {
    static final long FLUSH_MS = 60_000L;
    static final long IDLE_MS = 24 * 3600_000L;

    private transient ValueState<SubjectSchema> state;
    private transient Counter changes;
    private transient Counter overflow;

    @Override
    public void open(OpenContext ctx) {
        state = getRuntimeContext().getState(new ValueStateDescriptor<>("schema", SubjectSchema.class));
        changes = getRuntimeContext().getMetricGroup().counter("oopSchemaChanges");
        overflow = getRuntimeContext().getMetricGroup().counter("oopSchemaAttributesOverflow");
    }

    @Override
    public void processElement(Observation o, Context ctx, Collector<AttributeSnapshot> out) throws Exception {
        SubjectSchema st = state.value();
        if (st == null) st = new SubjectSchema();
        long overflowBefore = st.overflow;
        st.add(o, c -> {
            changes.inc();
            ctx.output(SchemaDriftJob.CHANGES, c);
        });
        if (st.overflow > overflowBefore) overflow.inc(st.overflow - overflowBefore);
        long now = ctx.timerService().currentProcessingTime();
        st.lastProcessed = now;
        if (st.flushAt == 0) {
            st.flushAt = now + FLUSH_MS;
            ctx.timerService().registerProcessingTimeTimer(st.flushAt);
        }
        state.update(st);
    }

    @Override
    public void onTimer(long ts, OnTimerContext ctx, Collector<AttributeSnapshot> out) throws Exception {
        SubjectSchema st = state.value();
        if (st == null) return;
        if (st.flushAt != 0 && ts >= st.flushAt) {
            out.collect(st.snapshot());
            st.flushAt = 0;
            ctx.timerService().registerProcessingTimeTimer(st.lastProcessed + IDLE_MS);
        }
        if (ts - st.lastProcessed >= IDLE_MS) {
            state.clear();
            return;
        }
        state.update(st);
    }
}
