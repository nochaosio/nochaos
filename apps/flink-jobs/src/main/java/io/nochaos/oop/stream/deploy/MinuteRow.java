package io.nochaos.oop.stream.deploy;

import java.util.HashMap;

/** One event-time minute of a service: stats per version (bounded, the rest under {@link #OTHER}). A Flink POJO. */
public class MinuteRow {
    public static final String OTHER = "\u0000other";
    public HashMap<String, OpStats> versions = new HashMap<>();

    public MinuteRow() {}

    public void add(String version, int maxVersions, double ms, boolean error) {
        String v = versions.containsKey(version) || versions.size() < maxVersions ? version : OTHER;
        versions.computeIfAbsent(v, k -> new OpStats()).add(ms, error);
    }

    public long total() {
        long n = 0;
        for (OpStats s : versions.values()) n += s.count;
        return n;
    }
}
