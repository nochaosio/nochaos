package io.nochaos.oop.stream.deploy;

import java.util.HashMap;

/**
 * Small per-service state read on every span: the versions seen (bounded),
 * the event clock and the deployment being tracked. The heavy parts (minute
 * rows, baseline slots, comparisons) live in MapState so a span only touches
 * the entries it updates. A Flink POJO.
 */
public class ServiceMeta {
    public String tenant = "";
    public String environment = "";
    public String service = "";
    /** Latest span start seen (ms): the module's notion of "now" for this service. */
    public long eventClock;
    /** Spans seen since the state was created (gates the first deployment). */
    public long totalSpans;
    /** version -> last span start seen (ms); at most {@link DeployTracker#MAX_VERSIONS}. */
    public HashMap<String, Long> versions = new HashMap<>();
    /** Operations in the registry MapState (at most {@link DeployTracker#MAX_OPS}). */
    public int opsCount;
    /** Processing time of the last span. */
    public long lastActivity;
    /** Pending processing-time timers (0 = none). */
    public long nextFlush;
    public long cleanupAt;
    public Deployment deployment;

    public ServiceMeta() {}

    /** The deployment being tracked. A Flink POJO. */
    public static class Deployment {
        public String id = "";
        public String version = "";
        public String previous = "";
        /** Start of the first span of the new version (ms). */
        public long startedAt;
        /** Processing time of the detection, a guard against a service that goes silent. */
        public long detectedAt;
        public String status = DeployTracker.IN_PROGRESS;
        public long endedAt;
        public String verdict = Verdicts.PENDING;
        public long verdictAt;
        public String comparison = Verdicts.NONE;
        /** Checkpoints evaluated so far (0..3, see {@link DeployTracker#CHECKPOINTS_MS}). */
        public int checkpoints;
        public double newShare;
        /** Spans of operations beyond the per-service bound (counted, not compared). */
        public long opsOverflow;

        public Deployment() {}

        public boolean verdictFinal() { return checkpoints >= DeployTracker.CHECKPOINTS_MS.length; }
    }
}
