package io.nochaos.oop.stream.common;

import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.metrics.v1.Metric;

/** Counts billable items in an OTLP payload: spans, data points or log records. */
public final class OtlpCounts {
    private OtlpCounts() {}

    public static long count(String signal, byte[] payload) {
        try {
            return switch (signal) {
                case "traces" -> of(ExportTraceServiceRequest.parseFrom(payload));
                case "logs" -> of(ExportLogsServiceRequest.parseFrom(payload));
                case "metrics" -> of(ExportMetricsServiceRequest.parseFrom(payload));
                default -> 1;
            };
        } catch (Exception e) {
            return 0;
        }
    }

    /** Spans of an already parsed request. */
    public static long of(ExportTraceServiceRequest req) {
        long n = 0;
        for (var rs : req.getResourceSpansList())
            for (var ss : rs.getScopeSpansList()) n += ss.getSpansCount();
        return n;
    }

    /** Log records of an already parsed request. */
    public static long of(ExportLogsServiceRequest req) {
        long n = 0;
        for (var rl : req.getResourceLogsList())
            for (var sl : rl.getScopeLogsList()) n += sl.getLogRecordsCount();
        return n;
    }

    /** Data points of an already parsed request. */
    public static long of(ExportMetricsServiceRequest req) {
        long n = 0;
        for (var rm : req.getResourceMetricsList())
            for (var sm : rm.getScopeMetricsList())
                for (Metric m : sm.getMetricsList()) n += dataPoints(m);
        return n;
    }

    static long dataPoints(Metric m) {
        return switch (m.getDataCase()) {
            case GAUGE -> m.getGauge().getDataPointsCount();
            case SUM -> m.getSum().getDataPointsCount();
            case HISTOGRAM -> m.getHistogram().getDataPointsCount();
            case EXPONENTIAL_HISTOGRAM -> m.getExponentialHistogram().getDataPointsCount();
            case SUMMARY -> m.getSummary().getDataPointsCount();
            default -> 0;
        };
    }
}
