package io.nochaos.oop.stream.schema;

import io.nochaos.oop.stream.common.Semconv;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import io.opentelemetry.proto.metrics.v1.ExponentialHistogramDataPoint;
import io.opentelemetry.proto.metrics.v1.HistogramDataPoint;
import io.opentelemetry.proto.metrics.v1.Metric;
import io.opentelemetry.proto.metrics.v1.NumberDataPoint;
import io.opentelemetry.proto.metrics.v1.ResourceMetrics;
import io.opentelemetry.proto.metrics.v1.ScopeMetrics;
import io.opentelemetry.proto.metrics.v1.SummaryDataPoint;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import io.opentelemetry.proto.trace.v1.ScopeSpans;
import io.opentelemetry.proto.trace.v1.Span;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

/**
 * Decodes one OTLP batch (traces, metrics or logs) of one tenant into
 * {@link Observation}s, one per (service, environment, subject, minute) of the
 * batch, so the keyed state is touched once per subject and batch rather than
 * once per record. Untrusted input: a malformed batch is reported through the
 * return value, never thrown; names are truncated and attributes per record
 * are capped.
 */
public final class Observations {
    private Observations() {}

    static final int MAX_NAME = 128;
    static final int MAX_SUBJECT = 128;
    /** Attributes looked at per record (resource and record attributes together). */
    static final int MAX_ATTRS_PER_RECORD = 256;
    /** Event time is trusted within this window around the Kafka timestamp. */
    static final long MAX_PAST_MS = 10 * 60_000L;
    static final long MAX_FUTURE_MS = 5 * 60_000L;

    public record Stats(int records, int attributesSkipped, boolean malformed) {}

    /** A resource attribute, decoded once per resource. */
    private record ResAttr(String name, String type, long hash) {}

    public static Stats decode(String tenant, String signal, byte[] payload, long kafkaMs, Consumer<Observation> out) {
        if (payload == null) return new Stats(0, 0, true);
        Batch b = new Batch(tenant, signal, kafkaMs);
        try {
            switch (signal) {
                case "traces" -> traces(ExportTraceServiceRequest.parseFrom(payload), b);
                case "metrics" -> metrics(ExportMetricsServiceRequest.parseFrom(payload), b);
                case "logs" -> logs(ExportLogsServiceRequest.parseFrom(payload), b);
                default -> { return new Stats(0, 0, true); }
            }
        } catch (Exception e) {
            return new Stats(0, 0, true);
        }
        b.obs.values().forEach(out);
        return new Stats(b.records, b.skipped, false);
    }

    private static void traces(ExportTraceServiceRequest req, Batch b) {
        for (ResourceSpans rs : req.getResourceSpansList()) {
            b.resource(rs.getResource().getAttributesList());
            for (ScopeSpans ss : rs.getScopeSpansList()) {
                for (Span sp : ss.getSpansList()) {
                    b.record(subjectOf(sp), sp.getStartTimeUnixNano(), sp.getAttributesList());
                }
            }
        }
    }

    private static void metrics(ExportMetricsServiceRequest req, Batch b) {
        for (ResourceMetrics rm : req.getResourceMetricsList()) {
            b.resource(rm.getResource().getAttributesList());
            for (ScopeMetrics sm : rm.getScopeMetricsList()) {
                for (Metric m : sm.getMetricsList()) {
                    String n = m.getName().isEmpty() ? "(unnamed)" : m.getName();
                    switch (m.getDataCase()) {
                        case GAUGE -> { for (NumberDataPoint p : m.getGauge().getDataPointsList()) b.record(n, p.getTimeUnixNano(), p.getAttributesList()); }
                        case SUM -> { for (NumberDataPoint p : m.getSum().getDataPointsList()) b.record(n, p.getTimeUnixNano(), p.getAttributesList()); }
                        case HISTOGRAM -> { for (HistogramDataPoint p : m.getHistogram().getDataPointsList()) b.record(n, p.getTimeUnixNano(), p.getAttributesList()); }
                        case EXPONENTIAL_HISTOGRAM -> { for (ExponentialHistogramDataPoint p : m.getExponentialHistogram().getDataPointsList()) b.record(n, p.getTimeUnixNano(), p.getAttributesList()); }
                        case SUMMARY -> { for (SummaryDataPoint p : m.getSummary().getDataPointsList()) b.record(n, p.getTimeUnixNano(), p.getAttributesList()); }
                        default -> {}
                    }
                }
            }
        }
    }

    private static void logs(ExportLogsServiceRequest req, Batch b) {
        for (ResourceLogs rl : req.getResourceLogsList()) {
            b.resource(rl.getResource().getAttributesList());
            for (ScopeLogs sl : rl.getScopeLogsList()) {
                String scope = sl.getScope().getName().isEmpty() ? "log" : sl.getScope().getName();
                for (LogRecord r : sl.getLogRecordsList()) {
                    long nanos = r.getTimeUnixNano() != 0 ? r.getTimeUnixNano() : r.getObservedTimeUnixNano();
                    b.record(scope, nanos, r.getAttributesList());
                }
            }
        }
    }

    /**
     * The subject of a span: its operation ("GET /cart/{id}" from the route,
     * or rpc service/method) when it has one, because span names may carry
     * ids (high cardinality), else the span name. The method resolves through
     * the semantic conventions, so a rename of http.method does not change
     * the subject it is judged under.
     */
    static String subjectOf(Span sp) {
        List<KeyValue> a = sp.getAttributesList();
        String route = Semconv.get(a, Semconv.HTTP_ROUTE);
        if (!route.isEmpty()) {
            String method = Semconv.resolve(a, Semconv.HTTP_METHOD);
            return method.isEmpty() ? route : Semconv.bound(method, 16) + " " + route;
        }
        String rpc = Semconv.get(a, Semconv.RPC_METHOD);
        if (!rpc.isEmpty()) {
            String svc = Semconv.get(a, Semconv.RPC_SERVICE);
            return svc.isEmpty() ? rpc : svc + "/" + rpc;
        }
        return sp.getName().isEmpty() ? "(unnamed)" : sp.getName();
    }

    /** Event time of a record, in ms, within [kafka - 10 min, kafka + 5 min]; the Kafka time when absent. */
    static long eventTime(long nanos, long kafkaMs) {
        if (kafkaMs <= 0) return nanos / 1_000_000L;
        if (nanos <= 0) return kafkaMs;
        long ms = nanos / 1_000_000L;
        return Math.max(kafkaMs - MAX_PAST_MS, Math.min(kafkaMs + MAX_FUTURE_MS, ms));
    }

    /** Aggregation state of one batch. */
    private static final class Batch {
        final String tenant;
        final String signal;
        final long kafkaMs;
        final Map<String, Observation> obs = new LinkedHashMap<>();
        String service = Semconv.UNKNOWN_SERVICE;
        String environment = "";
        List<ResAttr> res = List.of();
        int records;
        int skipped;

        Batch(String tenant, String signal, long kafkaMs) {
            this.tenant = tenant;
            this.signal = signal;
            this.kafkaMs = kafkaMs;
        }

        void resource(List<KeyValue> attrs) {
            String svc = Semconv.bound(Semconv.get(attrs, Semconv.SERVICE_NAME), MAX_NAME);
            service = svc.isEmpty() ? Semconv.UNKNOWN_SERVICE : svc;
            environment = Semconv.bound(Semconv.resolve(attrs, Semconv.DEPLOYMENT_ENVIRONMENT), 64);
            List<ResAttr> r = new ArrayList<>(Math.min(attrs.size(), MAX_ATTRS_PER_RECORD));
            for (KeyValue kv : attrs) {
                if (r.size() >= MAX_ATTRS_PER_RECORD) break;
                r.add(new ResAttr(Semconv.bound(kv.getKey(), MAX_NAME), Semconv.typeOf(kv.getValue()), Sketch.hash(kv.getValue())));
            }
            res = r;
        }

        void record(String subject, long nanos, List<KeyValue> attrs) {
            records++;
            long ts = eventTime(nanos, kafkaMs);
            long minute = Math.floorDiv(ts, 60_000L) * 60_000L;
            String s = Semconv.bound(subject, MAX_SUBJECT);
            String k = io.nochaos.oop.stream.common.Keys.of(service, environment, s, Long.toString(minute));
            Observation o = obs.get(k);
            if (o == null) {
                o = new Observation();
                o.tenant = tenant;
                o.environment = environment;
                o.service = service;
                o.signal = signal;
                o.subject = s;
                o.minute = minute;
                o.minTs = ts;
                obs.put(k, o);
            }
            o.records++;
            o.minTs = Math.min(o.minTs, ts);
            o.maxTs = Math.max(o.maxTs, ts);
            int n = 0;
            for (ResAttr ra : res) {
                add(o, Observation.Attr.RESOURCE, ra.name, ra.type, ra.hash);
                n++;
            }
            for (KeyValue kv : attrs) {
                if (n++ >= MAX_ATTRS_PER_RECORD) {
                    skipped++;
                    continue;
                }
                add(o, Observation.Attr.ATTRIBUTE, Semconv.bound(kv.getKey(), MAX_NAME), Semconv.typeOf(kv.getValue()), Sketch.hash(kv.getValue()));
            }
        }

        private static void add(Observation o, String scope, String name, String type, long hash) {
            if (name.isEmpty()) return;
            Observation.Attr a = o.attrs.computeIfAbsent(Observation.Attr.key(scope, name), x -> {
                Observation.Attr n = new Observation.Attr();
                n.scope = scope;
                n.name = name;
                n.sketch = Sketch.create();
                return n;
            });
            a.count++;
            a.types.merge(type, 1L, Long::sum);
            Sketch.add(a.sketch, hash);
        }
    }
}
