package io.nochaos.oop.stream.insights;

import java.util.HashMap;
import java.util.Map;

/** Per-tenant daily insight values plus services seen since the last flush. */
public class Snapshot {
    public String tenant;
    public String day;
    public Map<String, Double> values = new HashMap<>();
    public Map<String, Long> servicesSeen = new HashMap<>(); // name|env -> last seen epoch ms

    public Snapshot() {}
}
