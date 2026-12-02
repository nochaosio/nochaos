package io.nochaos.oop.stream.insights;

/**
 * One fact extracted from telemetry: kind is "service" (key = name|env),
 * "trace" (hash = trace id hash), "spans", "log" (key = severity) or "event" (key = type).
 */
public class Observation {
    public String tenant;
    public String kind;
    public String key;
    public long hash;
    public long count;

    public Observation() {}

    public Observation(String tenant, String kind, String key, long hash, long count) {
        this.tenant = tenant;
        this.kind = kind;
        this.key = key;
        this.hash = hash;
        this.count = count;
    }
}
