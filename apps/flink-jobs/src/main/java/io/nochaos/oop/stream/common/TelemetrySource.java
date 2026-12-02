package io.nochaos.oop.stream.common;

import java.nio.charset.StandardCharsets;
import org.apache.flink.api.common.typeinfo.TypeInformation;
import org.apache.flink.connector.kafka.source.KafkaSource;
import org.apache.flink.connector.kafka.source.enumerator.initializer.OffsetsInitializer;
import org.apache.flink.connector.kafka.source.reader.deserializer.KafkaRecordDeserializationSchema;
import org.apache.flink.util.Collector;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.common.header.Header;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** Kafka source over the telemetry topics, producing {@link RawRecord}s. */
public final class TelemetrySource {
    private TelemetrySource() {}

    public static KafkaSource<RawRecord> build(String groupId, boolean keepPayload, String... topics) {
        return KafkaSource.<RawRecord>builder()
                .setBootstrapServers(Env.kafka())
                .setTopics(topics.length > 0 ? java.util.List.of(topics) : Signals.TELEMETRY_TOPICS)
                .setGroupId(groupId)
                .setStartingOffsets(OffsetsInitializer.committedOffsets(org.apache.kafka.clients.consumer.OffsetResetStrategy.LATEST))
                .setDeserializer(new Deserializer(keepPayload))
                .setProperty("partition.discovery.interval.ms", "60000")
                .build();
    }

    static final class Deserializer implements KafkaRecordDeserializationSchema<RawRecord> {
        private static final Logger LOG = LoggerFactory.getLogger(TelemetrySource.class);
        private final boolean keepPayload;
        private long invalid;

        Deserializer(boolean keepPayload) { this.keepPayload = keepPayload; }

        @Override
        public void deserialize(ConsumerRecord<byte[], byte[]> rec, Collector<RawRecord> out) {
            String signal = Signals.fromTopic(rec.topic());
            byte[] value = rec.value();
            if (signal == null || value == null) return;
            String tenant = tenantOf(rec);
            if (!Signals.validTenant(tenant)) return;
            // One protobuf parse for both usage figures (OtlpCounts and MeteredBytes).
            Metering.Measure m;
            try {
                m = Metering.measure(signal, value);
            } catch (IllegalArgumentException e) {
                // A payload Java protobuf cannot parse (e.g. attributes nested
                // past its 100-level limit, which the Go gateways accept) must
                // never stop the job: it would restart on the same offset
                // forever and halt metering for every tenant. Bill its raw
                // size, count no items; the analytics jobs skip it.
                m = new Metering.Measure(value.length, 0);
                if (invalid++ % 1000 == 0) {
                    LOG.warn("invalid {} payload of tenant {} at {}/{}@{} metered by raw size ({} so far): {}",
                            signal, tenant, rec.topic(), rec.partition(), rec.offset(), invalid,
                            e.getCause() != null ? e.getCause().getMessage() : e.getMessage());
                }
            }
            out.collect(new RawRecord(tenant, signal, m.bytes(), m.items(), rec.timestamp(), keepPayload ? value : null));
        }

        static String tenantOf(ConsumerRecord<byte[], byte[]> rec) {
            Header h = rec.headers().lastHeader("x-tenant-id");
            if (h != null && h.value() != null) return new String(h.value(), StandardCharsets.UTF_8);
            return rec.key() == null ? null : new String(rec.key(), StandardCharsets.UTF_8);
        }

        @Override
        public TypeInformation<RawRecord> getProducedType() { return TypeInformation.of(RawRecord.class); }
    }
}
