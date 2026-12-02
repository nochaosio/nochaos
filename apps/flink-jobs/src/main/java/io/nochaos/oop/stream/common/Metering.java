package io.nochaos.oop.stream.common;

import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;

/**
 * Billable bytes and items of one payload, parsing an OTLP payload once.
 * Exactly {@code (MeteredBytes.count, OtlpCounts.count)} of the same bytes
 * (items is 1 for events), which every source record used to compute with
 * two protobuf parses: an invalid OTLP payload throws the same
 * IllegalArgumentException MeteredBytes.count throws.
 */
public final class Metering {
    private Metering() {}

    public record Measure(int bytes, long items) {}

    public static Measure measure(String signal, byte[] payload) {
        try {
            switch (signal) {
                case "traces" -> {
                    var req = ExportTraceServiceRequest.parseFrom(payload);
                    return new Measure(MeteredBytes.of(req), OtlpCounts.of(req));
                }
                case "logs" -> {
                    var req = ExportLogsServiceRequest.parseFrom(payload);
                    return new Measure(MeteredBytes.of(req), OtlpCounts.of(req));
                }
                case "metrics" -> {
                    var req = ExportMetricsServiceRequest.parseFrom(payload);
                    return new Measure(MeteredBytes.of(req), OtlpCounts.of(req));
                }
                default -> { /* below */ }
            }
        } catch (Exception e) {
            throw new IllegalArgumentException("Cannot meter invalid " + signal + " payload", e);
        }
        long items = signal.equals("events") ? 1 : OtlpCounts.count(signal, payload);
        return new Measure(MeteredBytes.count(signal, payload), items);
    }
}
