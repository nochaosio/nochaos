package io.nochaos.oop.stream.schema;

import io.nochaos.oop.stream.common.JdbcSink;
import io.nochaos.oop.stream.common.Jobs;
import io.nochaos.oop.stream.common.RawRecord;
import io.nochaos.oop.stream.common.TelemetrySource;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Timestamp;
import org.apache.flink.api.common.eventtime.WatermarkStrategy;
import org.apache.flink.api.common.functions.OpenContext;
import org.apache.flink.api.common.functions.RichFlatMapFunction;
import org.apache.flink.api.common.typeinfo.TypeInformation;
import org.apache.flink.metrics.Counter;
import org.apache.flink.streaming.api.datastream.DataStream;
import org.apache.flink.streaming.api.datastream.SingleOutputStreamOperator;
import org.apache.flink.util.Collector;
import org.apache.flink.util.OutputTag;

/**
 * schema-drift: learns the attribute schema (keys, OTLP value types and
 * approximate distinct-value counts, never values) of every span operation,
 * metric and log scope of every service, and reports how it changes:
 * attributes added or removed, type changes, semantic convention renames,
 * deprecated names, cardinality jumps and state limits (see
 * {@link SubjectSchema}).
 *
 * <p>Pipeline: otlp.traces + otlp.metrics + otlp.logs -> per-batch
 * {@link Observation}s -> {@link SubjectGate} keyed by (tenant, environment,
 * service), bounding subjects per service -> {@link SchemaLearner} keyed by
 * (tenant, environment, service, signal, subject) -> PostgreSQL
 * schema_attributes (the current schema, absolute rows) and schema_changes
 * (one row per change, stable id; the API owns the acknowledgement columns).
 */
public final class SchemaDriftJob {
    private SchemaDriftJob() {}

    public static final OutputTag<SchemaChange> CHANGES = new OutputTag<>("schema-changes", TypeInformation.of(SchemaChange.class));

    public static void main(String[] args) throws Exception {
        var env = Jobs.env();
        attach(env.fromSource(
                TelemetrySource.build("oop-flink-schema-drift", true, "otlp.traces", "otlp.metrics", "otlp.logs"),
                WatermarkStrategy.noWatermarks(), "otlp-telemetry"));
        env.execute("schema-drift");
    }

    /** The job's operators over raw telemetry records (separate from main so the graph can be built in tests). */
    static void attach(DataStream<RawRecord> raw) {
        DataStream<Observation> obs = raw.flatMap(new Decode()).name("schema-decode").uid("schema-decode");
        SingleOutputStreamOperator<Observation> admitted = obs
                .keyBy(Observation::serviceKey)
                .process(new SubjectGate()).name("schema-subject-gate").uid("schema-subject-gate");
        SingleOutputStreamOperator<AttributeSnapshot> schemas = admitted
                .keyBy(Observation::subjectKey)
                .process(new SchemaLearner()).name("schema-learner").uid("schema-learner");
        schemas.sinkTo(new AttributeSink()).name("postgres-schema-attributes").uid("postgres-schema-attributes");
        admitted.getSideOutput(CHANGES).union(schemas.getSideOutput(CHANGES))
                .sinkTo(new ChangeSink()).name("postgres-schema-changes").uid("postgres-schema-changes");
    }

    /** OTLP batch -> observations; counts what it cannot read instead of failing. */
    static final class Decode extends RichFlatMapFunction<RawRecord, Observation> {
        private transient Counter malformed;
        private transient Counter skipped;

        @Override
        public void open(OpenContext ctx) {
            malformed = getRuntimeContext().getMetricGroup().counter("oopBatchesMalformed");
            skipped = getRuntimeContext().getMetricGroup().counter("oopSchemaAttributesSkipped");
        }

        @Override
        public void flatMap(RawRecord r, Collector<Observation> out) {
            Observations.Stats st = Observations.decode(r.tenant, r.signal, r.payload, r.timestamp, out::collect);
            if (st.malformed()) malformed.inc();
            skipped.inc(st.attributesSkipped());
        }
    }

    /**
     * Changes: written once, rewritten identically on replay. Only the
     * stream-owned columns are updated on conflict, never acked_by/acked_at.
     */
    static final class ChangeSink extends JdbcSink<SchemaChange> {
        static final String UPSERT = """
                INSERT INTO schema_changes (tenant_id, id, environment, service, signal, subject, kind, attribute, scope,
                                            old_value, new_value, detected_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT (tenant_id, id) DO UPDATE SET environment = EXCLUDED.environment, service = EXCLUDED.service,
                    signal = EXCLUDED.signal, subject = EXCLUDED.subject, kind = EXCLUDED.kind, attribute = EXCLUDED.attribute,
                    scope = EXCLUDED.scope, old_value = EXCLUDED.old_value, new_value = EXCLUDED.new_value,
                    detected_at = EXCLUDED.detected_at""";

        @Override
        protected void apply(Connection c, SchemaChange ch) throws SQLException {
            try (var st = c.prepareStatement(UPSERT)) {
                st.setString(1, ch.tenant);
                st.setString(2, ch.id);
                st.setString(3, ch.environment);
                st.setString(4, ch.service);
                st.setString(5, ch.signal);
                st.setString(6, ch.subject);
                st.setString(7, ch.kind);
                st.setString(8, ch.attribute);
                st.setString(9, ch.scope);
                st.setString(10, ch.oldValue);
                st.setString(11, ch.newValue);
                st.setTimestamp(12, new Timestamp(ch.detectedAt));
                st.executeUpdate();
            }
        }
    }

    /**
     * The current schema of a subject: upsert every key, delete the subject's
     * keys that left it. A row is rewritten only when something in it changed
     * or its last_seen is more than 5 minutes behind: every subject flushes
     * once a minute, and rewriting every unchanged row just to move last_seen
     * cost hundreds of UPDATEs a second on a busy installation.
     */
    static final class AttributeSink extends JdbcSink<AttributeSnapshot> {
        static final String UPSERT = """
                INSERT INTO schema_attributes (tenant_id, environment, service, signal, subject, scope, attribute, value_type,
                                               cardinality_estimate, first_seen, last_seen)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT (tenant_id, environment, service, signal, subject, scope, attribute) DO UPDATE SET
                    value_type = EXCLUDED.value_type, cardinality_estimate = EXCLUDED.cardinality_estimate,
                    first_seen = EXCLUDED.first_seen, last_seen = EXCLUDED.last_seen
                WHERE schema_attributes.value_type IS DISTINCT FROM EXCLUDED.value_type
                   OR schema_attributes.cardinality_estimate IS DISTINCT FROM EXCLUDED.cardinality_estimate
                   OR schema_attributes.first_seen IS DISTINCT FROM EXCLUDED.first_seen
                   OR schema_attributes.last_seen < EXCLUDED.last_seen - interval '5 minutes'""";
        static final String PRUNE = """
                DELETE FROM schema_attributes
                WHERE tenant_id = ? AND environment = ? AND service = ? AND signal = ? AND subject = ?
                  AND NOT ((scope || '/' || attribute) = ANY (?))""";

        @Override
        protected void apply(Connection c, AttributeSnapshot s) throws SQLException {
            try (var up = c.prepareStatement(UPSERT); var del = c.prepareStatement(PRUNE)) {
                String[] keep = new String[s.rows.size()];
                int i = 0;
                for (AttributeSnapshot.Row r : s.rows) {
                    up.setString(1, s.tenant);
                    up.setString(2, s.environment);
                    up.setString(3, s.service);
                    up.setString(4, s.signal);
                    up.setString(5, s.subject);
                    up.setString(6, r.scope);
                    up.setString(7, r.attribute);
                    up.setString(8, r.valueType);
                    up.setLong(9, r.cardinality);
                    up.setTimestamp(10, new Timestamp(r.firstSeen));
                    up.setTimestamp(11, new Timestamp(r.lastSeen));
                    up.addBatch();
                    keep[i++] = Observation.Attr.key(r.scope, r.attribute);
                }
                if (!s.rows.isEmpty()) up.executeBatch();
                del.setString(1, s.tenant);
                del.setString(2, s.environment);
                del.setString(3, s.service);
                del.setString(4, s.signal);
                del.setString(5, s.subject);
                del.setArray(6, c.createArrayOf("text", keep));
                del.executeUpdate();
            }
        }
    }
}
