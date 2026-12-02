package io.nochaos.oop.stream.schema;

import java.util.HashMap;

/**
 * The shape of the records of one schema subject (a span operation, a metric
 * or a log scope of one service) within one OTLP batch and one event-time
 * minute: how many records, and for each attribute key its value types and a
 * sketch of its distinct values. Never the values themselves. A POJO.
 */
public class Observation {
    public String tenant = "";
    public String environment = "";
    public String service = "";
    /** traces, metrics or logs */
    public String signal = "";
    /** span operation, metric name or log scope name */
    public String subject = "";
    /** Event-time minute (epoch ms) of these records. */
    public long minute;
    public long minTs;
    public long maxTs;
    public long records;
    /** {@link Attr#key(String, String)} -> what was seen of it */
    public HashMap<String, Attr> attrs = new HashMap<>();

    public Observation() {}

    /** One attribute key in this observation. A POJO. */
    public static class Attr {
        public static final String RESOURCE = "resource";
        public static final String ATTRIBUTE = "attribute";

        /** resource or attribute */
        public String scope = "";
        public String name = "";
        public long count;
        /** OTLP value type -> records */
        public HashMap<String, Long> types = new HashMap<>();
        /** {@link Sketch} registers of the values' hashes. */
        public byte[] sketch;

        public Attr() {}

        /** Map key of an attribute: scopes are a fixed set, so the prefix cannot collide. */
        public static String key(String scope, String name) {
            return scope + "/" + name;
        }

        /** The most frequent type ("" when none). Ties go to the alphabetically first type, for determinism. */
        public static String dominant(HashMap<String, Long> types) {
            String best = "";
            long n = -1;
            for (var e : types.entrySet()) {
                if (e.getValue() > n || (e.getValue() == n && e.getKey().compareTo(best) < 0)) {
                    best = e.getKey();
                    n = e.getValue();
                }
            }
            return best;
        }
    }

    public String subjectKey() {
        return io.nochaos.oop.stream.common.Keys.of(tenant, environment, service, signal, subject);
    }

    public String serviceKey() {
        return io.nochaos.oop.stream.common.Keys.of(tenant, environment, service);
    }
}
