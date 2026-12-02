package io.nochaos.oop.stream.insights;

import io.nochaos.oop.stream.common.JdbcSink;
import io.nochaos.oop.stream.common.Jobs;
import io.nochaos.oop.stream.common.RawRecord;
import io.nochaos.oop.stream.common.RedisSink;
import io.nochaos.oop.stream.common.TelemetrySource;
import java.sql.Connection;
import java.sql.Date;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import org.apache.flink.api.common.eventtime.WatermarkStrategy;
import org.apache.flink.streaming.api.datastream.DataStream;
import org.apache.flink.util.Collector;
import redis.clients.jedis.UnifiedJedis;

/**
 * telemetry-insights (docs/architecture.md#stream-processing): distinct
 * services, traces (HLL), spans, logs by severity and events by type, per
 * tenant and day. Outputs: Redis oop:insights:<tenant> (home page) and
 * PostgreSQL insights_*.
 */
public final class TelemetryInsightsJob {
    public static void main(String[] args) throws Exception {
        var env = Jobs.env();
        DataStream<RawRecord> raw = env.fromSource(
                TelemetrySource.build("oop-flink-insights", true, "otlp.traces", "otlp.logs", "events.raw"),
                WatermarkStrategy.noWatermarks(), "telemetry");
        DataStream<Snapshot> snaps = raw
                .flatMap((RawRecord r, Collector<Observation> out) -> Extract.from(r, out::collect))
                .returns(Observation.class).name("extract")
                .keyBy(o -> o.tenant)
                .process(new InsightsFunction()).name("insights").uid("insights");
        snaps.sinkTo(new SnapshotRedisSink()).name("redis-insights").uid("redis-insights");
        snaps.sinkTo(new SnapshotJdbcSink()).name("postgres-insights").uid("postgres-insights");

        // Error tracking: group error spans by fingerprint (docs/decisions.md D24).
        raw.flatMap((RawRecord r, Collector<ErrorSample> out) -> ErrorGroups.from(r, out::collect))
                .returns(ErrorSample.class).name("errors")
                .keyBy(e -> e.tenant + "|" + e.fingerprint)
                .process(new ErrorGroupFunction()).name("error-groups").uid("error-groups")
                .sinkTo(new ErrorGroupSink()).name("postgres-errors").uid("postgres-errors");
        env.execute("telemetry-insights");
    }

    static final class ErrorGroupSink extends JdbcSink<ErrorGroupFunction.Group> {
        @Override
        protected void apply(Connection c, ErrorGroupFunction.Group g) throws SQLException {
            ErrorSample e = g.last;
            try (var grp = c.prepareStatement("""
                    INSERT INTO error_groups (tenant_id, fingerprint, environment, service, operation, error_type, message, stacktrace,
                                              first_seen, last_seen, total, sample_traces)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
                    ON CONFLICT (tenant_id, fingerprint) DO UPDATE SET operation=EXCLUDED.operation,
                        stacktrace=CASE WHEN EXCLUDED.stacktrace <> '' THEN EXCLUDED.stacktrace ELSE error_groups.stacktrace END,
                        first_seen=LEAST(error_groups.first_seen, EXCLUDED.first_seen), last_seen=GREATEST(error_groups.last_seen, EXCLUDED.last_seen),
                        total=GREATEST(error_groups.total, EXCLUDED.total), sample_traces=EXCLUDED.sample_traces""");
                 var min = c.prepareStatement("""
                    INSERT INTO error_minutes (tenant_id, fingerprint, minute, count) VALUES (?,?,?,?)
                    ON CONFLICT (tenant_id, fingerprint, minute) DO UPDATE SET count = EXCLUDED.count""")) {
                grp.setString(1, e.tenant);
                grp.setString(2, e.fingerprint);
                grp.setString(3, text(e.environment));
                grp.setString(4, text(e.service));
                grp.setString(5, text(e.operation));
                grp.setString(6, text(e.type));
                grp.setString(7, text(e.message));
                grp.setString(8, text(e.stacktrace));
                grp.setTimestamp(9, new Timestamp(g.firstSeen));
                grp.setTimestamp(10, new Timestamp(g.lastSeen));
                grp.setLong(11, g.total);
                grp.setArray(12, c.createArrayOf("text", g.samples.toArray()));
                grp.executeUpdate();
                for (var m : g.minutes.entrySet()) {
                    min.setString(1, e.tenant);
                    min.setString(2, e.fingerprint);
                    min.setTimestamp(3, new Timestamp(m.getKey()));
                    min.setLong(4, m.getValue());
                    min.addBatch();
                }
                min.executeBatch();
            }
        }
    }

    static final class SnapshotRedisSink extends RedisSink<Snapshot> {
        @Override
        protected void apply(UnifiedJedis redis, Snapshot s) {
            Map<String, String> m = new HashMap<>();
            s.values.forEach((k, v) -> m.put(k, String.valueOf(v.longValue())));
            String key = "oop:insights:" + s.tenant;
            redis.hset(key, m);
            redis.expire(key, 3 * 24 * 3600);
        }
    }

    static final class SnapshotJdbcSink extends JdbcSink<Snapshot> {
        @Override
        protected void apply(Connection c, Snapshot s) throws SQLException {
            try (var day = c.prepareStatement("""
                    INSERT INTO insights_day (tenant_id, day, metric, value) VALUES (?,?,?,?)
                    ON CONFLICT (tenant_id, day, metric) DO UPDATE SET value = EXCLUDED.value""");
                 var svc = c.prepareStatement("""
                    INSERT INTO insights_services (tenant_id, service_name, environment, first_seen, last_seen) VALUES (?,?,?,?,?)
                    ON CONFLICT (tenant_id, service_name, environment) DO UPDATE SET last_seen = GREATEST(insights_services.last_seen, EXCLUDED.last_seen)""")) {
                for (var e : s.values.entrySet()) {
                    if (e.getKey().startsWith("event_type:")) continue;
                    day.setString(1, s.tenant);
                    day.setDate(2, Date.valueOf(s.day));
                    day.setString(3, e.getKey());
                    day.setDouble(4, e.getValue());
                    day.addBatch();
                }
                day.executeBatch();
                for (var e : s.servicesSeen.entrySet()) {
                    String[] parts = e.getKey().split("\\|", 2);
                    Timestamp at = Timestamp.from(Instant.ofEpochMilli(e.getValue()));
                    svc.setString(1, s.tenant);
                    svc.setString(2, parts[0]);
                    svc.setString(3, parts.length > 1 ? parts[1] : "");
                    svc.setTimestamp(4, at);
                    svc.setTimestamp(5, at);
                    svc.addBatch();
                }
                svc.executeBatch();
            }
        }
    }
}
