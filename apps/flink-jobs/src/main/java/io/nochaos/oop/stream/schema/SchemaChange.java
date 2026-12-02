package io.nochaos.oop.stream.schema;

import io.nochaos.oop.stream.common.Keys;

/**
 * One detected schema change. old/new values are attribute types, attribute
 * names or counts, never attribute values. The id is stable (see
 * {@link #of}), so a replay rewrites the same row. A POJO.
 */
public class SchemaChange {
    public static final String ADDED = "attribute_added";
    public static final String REMOVED = "attribute_removed";
    public static final String TYPE_CHANGED = "type_changed";
    public static final String SEMCONV_RENAME = "semconv_rename";
    public static final String CARDINALITY_JUMP = "cardinality_jump";
    public static final String DEPRECATED = "deprecated_attribute";
    public static final String LIMIT_REACHED = "limit_reached";

    public String tenant = "";
    public String id = "";
    public String environment = "";
    public String service = "";
    public String signal = "";
    public String subject = "";
    public String kind = "";
    public String attribute = "";
    /** resource or attribute ("" for limits that are not about one attribute) */
    public String scope = "";
    public String oldValue = "";
    public String newValue = "";
    /** Epoch ms: end of the event-time window that showed the change. */
    public long detectedAt;

    public SchemaChange() {}

    /** id = Keys.id(tenant, env, service, signal, subject, kind, attribute, start minute). */
    public static SchemaChange of(String tenant, String environment, String service, String signal, String subject,
                                  String kind, String scope, String attribute, String oldValue, String newValue,
                                  long windowStart, long detectedAt) {
        SchemaChange c = new SchemaChange();
        c.tenant = tenant;
        c.environment = environment;
        c.service = service;
        c.signal = signal;
        c.subject = subject;
        c.kind = kind;
        c.scope = scope;
        c.attribute = attribute;
        c.oldValue = oldValue == null ? "" : oldValue;
        c.newValue = newValue == null ? "" : newValue;
        c.detectedAt = detectedAt;
        c.id = Keys.id(tenant, environment, service, signal, subject, kind, attribute, Long.toString(windowStart));
        return c;
    }

    @Override
    public String toString() {
        return kind + " " + scope + "/" + attribute + " " + oldValue + " -> " + newValue + " @" + subject;
    }
}
