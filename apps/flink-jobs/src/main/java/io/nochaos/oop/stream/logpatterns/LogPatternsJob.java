package io.nochaos.oop.stream.logpatterns;

import io.nochaos.oop.stream.common.JdbcSink;
import io.nochaos.oop.stream.common.Jobs;
import io.nochaos.oop.stream.common.RawRecord;
import io.nochaos.oop.stream.common.TelemetrySource;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.sql.Types;
import org.apache.flink.api.common.eventtime.WatermarkStrategy;
import org.apache.flink.streaming.api.datastream.SingleOutputStreamOperator;
import org.apache.flink.util.Collector;

/**
 * log-patterns: streaming Drain log templates per tenant, environment and
 * service (Logs -> Log patterns). Lines are masked in the decoder (emails,
 * IPs, ids, numbers, quoted strings...) before they reach state, so neither
 * templates nor examples carry raw values. Outputs log_patterns,
 * log_pattern_minutes and log_pattern_events in PostgreSQL.
 */
public final class LogPatternsJob {
    private LogPatternsJob() {}

    public static void main(String[] args) throws Exception {
        Settings settings = new Settings();
        var env = Jobs.env();
        SingleOutputStreamOperator<PatternSnapshot> patterns = env.fromSource(
                        TelemetrySource.build("oop-flink-log-patterns", true, "otlp.logs"),
                        WatermarkStrategy.noWatermarks(), "otlp-logs")
                .uid("log-patterns-source")
                .flatMap((RawRecord r, Collector<LogLine> out) -> LogDecoder.decode(r, out::collect))
                .returns(LogLine.class).name("decode-and-mask").uid("log-patterns-decode")
                .keyBy(l -> l.tenant)
                .process(new ServiceBudget(settings.maxServicesPerTenant)).name("service-budget").uid("log-patterns-service-budget")
                .keyBy(LogLine::key)
                .process(new LogPatternFunction(settings)).name("drain").uid("log-patterns-drain");
        patterns.sinkTo(new PatternSink()).name("postgres-log-patterns").uid("postgres-log-patterns");
        patterns.getSideOutput(LogPatternFunction.EVENTS)
                .sinkTo(new EventSink()).name("postgres-log-pattern-events").uid("postgres-log-pattern-events");
        env.execute("log-patterns");
    }

    /** Absolute upserts: a replayed snapshot rewrites the same values. */
    static final class PatternSink extends JdbcSink<PatternSnapshot> {
        @Override
        protected void apply(Connection c, PatternSnapshot p) throws SQLException {
            try (var pat = c.prepareStatement("""
                    INSERT INTO log_patterns (tenant_id, id, environment, service, template, severity, first_seen, last_seen,
                                              total, bytes, example, max_lines, is_new_until)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
                    ON CONFLICT (tenant_id, id) DO UPDATE SET template = EXCLUDED.template, severity = EXCLUDED.severity,
                        first_seen = LEAST(log_patterns.first_seen, EXCLUDED.first_seen),
                        last_seen = GREATEST(log_patterns.last_seen, EXCLUDED.last_seen),
                        total = GREATEST(log_patterns.total, EXCLUDED.total), bytes = GREATEST(log_patterns.bytes, EXCLUDED.bytes),
                        example = CASE WHEN log_patterns.example = '' THEN EXCLUDED.example ELSE log_patterns.example END,
                        max_lines = GREATEST(log_patterns.max_lines, EXCLUDED.max_lines),
                        is_new_until = COALESCE(EXCLUDED.is_new_until, log_patterns.is_new_until)""");
                 var min = c.prepareStatement("""
                    INSERT INTO log_pattern_minutes (tenant_id, id, minute, count, bytes) VALUES (?,?,?,?,?)
                    ON CONFLICT (tenant_id, id, minute) DO UPDATE SET count = EXCLUDED.count, bytes = EXCLUDED.bytes""")) {
                pat.setString(1, p.tenant);
                pat.setString(2, p.id);
                pat.setString(3, p.environment);
                pat.setString(4, p.service);
                pat.setString(5, p.template);
                pat.setString(6, p.severity);
                pat.setTimestamp(7, new Timestamp(p.firstSeen));
                pat.setTimestamp(8, new Timestamp(p.lastSeen));
                pat.setLong(9, p.total);
                pat.setLong(10, p.bytes);
                pat.setString(11, p.example);
                pat.setInt(12, p.maxLines);
                if (p.newUntil > 0) pat.setTimestamp(13, new Timestamp(p.newUntil));
                else pat.setNull(13, Types.TIMESTAMP_WITH_TIMEZONE);
                pat.executeUpdate();
                for (int i = 0; i < p.minuteStarts.length; i++) {
                    min.setString(1, p.tenant);
                    min.setString(2, p.id);
                    min.setTimestamp(3, new Timestamp(p.minuteStarts[i]));
                    min.setLong(4, p.minuteCounts[i]);
                    min.setLong(5, p.minuteBytes[i]);
                    min.addBatch();
                }
                if (p.minuteStarts.length > 0) min.executeBatch();
            }
        }
    }

    /** Events are identified by (tenant, id, kind, at): a replay inserts nothing new. */
    static final class EventSink extends JdbcSink<PatternEvent> {
        @Override
        protected void apply(Connection c, PatternEvent e) throws SQLException {
            try (var ins = c.prepareStatement("""
                    INSERT INTO log_pattern_events (tenant_id, id, kind, at, detail) VALUES (?,?,?,?,?::jsonb)
                    ON CONFLICT (tenant_id, id, kind, at) DO NOTHING""")) {
                ins.setString(1, e.tenant);
                ins.setString(2, e.id);
                ins.setString(3, e.kind);
                ins.setTimestamp(4, new Timestamp(e.at));
                ins.setString(5, e.detail);
                ins.executeUpdate();
            }
        }
    }
}
