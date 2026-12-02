package io.nochaos.oop.stream.deploy;

import java.util.ArrayList;
import java.util.List;

/** Absolute state of one deployment and its operations, written with upserts. A Flink POJO. */
public class DeploymentUpdate {
    public String tenant = "";
    public String environment = "";
    public String service = "";
    public String id = "";
    public String version = "";
    public String previousVersion = "";
    public long startedAt;
    /** Latest span of the new version (ms). */
    public long lastSeen;
    public String status = "";
    public String verdict = "";
    /** 0 while pending. */
    public long verdictAt;
    public String comparison = "";
    public double newShare;
    /** JSON object (see DeployTracker#summary). */
    public String summary = "{}";
    public List<Op> ops = new ArrayList<>();

    public DeploymentUpdate() {}

    /** One operation row. JSON columns hold {count, errors, error_rate, p50_ms, p95_ms, hist}. */
    public static class Op {
        public String operation = "";
        public String baseline = "{}";
        public String concurrent = "{}";
        public String candidate = "{}";
        public String verdict = "";
        public List<String> reasons = new ArrayList<>();

        public Op() {}
    }
}
