package io.nochaos.oop.stream.usage;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.nochaos.oop.stream.common.Env;
import io.nochaos.oop.stream.common.JdbcSink;
import io.nochaos.oop.stream.common.Jobs;
import io.nochaos.oop.stream.common.RawRecord;
import io.nochaos.oop.stream.common.RedisSink;
import io.nochaos.oop.stream.common.Signals;
import io.nochaos.oop.stream.common.TelemetrySource;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.Date;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Map;
import org.apache.flink.api.common.eventtime.WatermarkStrategy;
import org.apache.flink.api.common.serialization.SerializationSchema;
import org.apache.flink.connector.base.DeliveryGuarantee;
import org.apache.flink.connector.kafka.sink.KafkaRecordSerializationSchema;
import org.apache.flink.connector.kafka.sink.KafkaSink;
import org.apache.flink.streaming.api.datastream.DataStream;
import redis.clients.jedis.UnifiedJedis;

/**
 * usage-aggregator (docs/architecture.md#stream-processing): bytes and items per tenant and signal.
 * Outputs: Redis live counters (portal), PostgreSQL usage_minute/usage_day
 * (history) and Kafka platform.usage (the per-minute usage stream, for other consumers).
 */
public final class UsageAggregatorJob {
    private static final ObjectMapper JSON = new ObjectMapper();

    public static void main(String[] args) throws Exception {
        var env = Jobs.env();
        DataStream<RawRecord> raw = env.fromSource(
                TelemetrySource.build("oop-flink-usage", false), WatermarkStrategy.noWatermarks(), "telemetry");
        DataStream<UsageUpdate> usage = raw.keyBy(RawRecord::key).process(new UsageFunction()).name("usage").uid("usage");

        usage.sinkTo(new LiveSink()).name("redis-live").uid("redis-live");
        usage.sinkTo(new HistorySink()).name("postgres-usage").uid("postgres-usage");
        usage.sinkTo(KafkaSink.<UsageUpdate>builder()
                        .setBootstrapServers(Env.kafka())
                        .setDeliveryGuarantee(DeliveryGuarantee.AT_LEAST_ONCE)
                        .setRecordSerializer(KafkaRecordSerializationSchema.<UsageUpdate>builder()
                                .setTopic(Signals.USAGE_TOPIC)
                                .setKeySerializationSchema(new KeySchema())
                                .setValueSerializationSchema(new JsonSchema())
                                .build())
                        .build())
                .name("kafka-usage").uid("kafka-usage");

        env.execute("usage-aggregator");
    }

    /** Concrete classes (not lambdas): KafkaSink extracts their type for lineage. */
    static final class KeySchema implements SerializationSchema<UsageUpdate> {
        @Override
        public byte[] serialize(UsageUpdate u) { return u.tenant.getBytes(StandardCharsets.UTF_8); }
    }

    static final class JsonSchema implements SerializationSchema<UsageUpdate> {
        @Override
        public byte[] serialize(UsageUpdate u) {
            try {
                return JSON.writeValueAsBytes(u);
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        }
    }

    /** oop:live:<tenant> fields <signal>:bps, :ips, :month (keys.Live in Go). */
    static final class LiveSink extends RedisSink<UsageUpdate> {
        @Override
        protected void apply(UnifiedJedis redis, UsageUpdate u) {
            String key = "oop:live:" + u.tenant;
            redis.hset(key, Map.of(
                    u.signal + ":bps", String.valueOf(u.bytesPerSec),
                    u.signal + ":ips", String.valueOf(u.itemsPerSec),
                    u.signal + ":month", String.valueOf(u.monthBytes),
                    u.signal + ":at", String.valueOf(u.at)));
            redis.expire(key, 40 * 24 * 3600);
        }
    }

    /**
     * Totals within a minute/day only grow, so stored rows never go down: an
     * update from a key that restarted without state (smaller, partial) cannot
     * overwrite what was already counted (UsageFunction seeds such
     * keys from these rows).
     */
    static final class HistorySink extends JdbcSink<UsageUpdate> {
        @Override
        protected void apply(Connection c, UsageUpdate u) throws SQLException {
            try (var m = c.prepareStatement("""
                    INSERT INTO usage_minute (tenant_id, signal, ts, bytes, items) VALUES (?,?,?,?,?)
                    ON CONFLICT (tenant_id, signal, ts) DO UPDATE
                    SET bytes = GREATEST(usage_minute.bytes, EXCLUDED.bytes), items = GREATEST(usage_minute.items, EXCLUDED.items)""");
                 var d = c.prepareStatement("""
                    INSERT INTO usage_day (tenant_id, signal, day, bytes, items) VALUES (?,?,?,?,?)
                    ON CONFLICT (tenant_id, signal, day) DO UPDATE
                    SET bytes = GREATEST(usage_day.bytes, EXCLUDED.bytes), items = GREATEST(usage_day.items, EXCLUDED.items)""")) {
                m.setString(1, u.tenant);
                m.setString(2, u.signal);
                m.setTimestamp(3, Timestamp.from(Instant.parse(u.minute)));
                m.setLong(4, u.minuteBytes);
                m.setLong(5, u.minuteItems);
                m.executeUpdate();
                d.setString(1, u.tenant);
                d.setString(2, u.signal);
                d.setDate(3, Date.valueOf(u.day));
                d.setLong(4, u.dayBytes);
                d.setLong(5, u.dayItems);
                d.executeUpdate();
            }
        }
    }
}
