package io.nochaos.oop.stream.patterns;

import java.util.ArrayList;
import java.util.List;

/**
 * One final minute of one series: the CLIENT calls of a caller to one callee
 * (with a per-operation breakdown) or the SERVER requests of one service.
 * Emitted once per series and minute by {@link MinuteAggregator}. A Flink POJO.
 */
public class MinuteStats {
    public String tenant = "";
    public String environment = "";
    public String service = "";
    /** Callee for CLIENT calls, "" for SERVER requests. */
    public String peer = "";
    public boolean server;
    public long minute;
    public long calls;
    public long errors;
    public double durationSumMs;
    /** Calls and errors per 10 s slot of the minute (breaker shape). */
    public int[] slotCalls = new int[Thresholds.SLOTS];
    public int[] slotErrors = new int[Thresholds.SLOTS];
    /** Calls whose span reported the breaker open (or half open), and closed. */
    public long breakerOpen;
    public long breakerClosed;
    /** Operations (CLIENT only), at most {@link MinuteAggregator#MAX_OPS}. */
    public List<OpStats> ops = new ArrayList<>();
    /** Up to 5 trace ids of failed calls or requests. */
    public List<String> errorTraces = new ArrayList<>();

    public MinuteStats() {}

    public double errorRate() {
        return calls == 0 ? 0 : errors / (double) calls;
    }

    /** An empty minute of the same series (a minute in which nothing was called). */
    public static MinuteStats empty(MinuteStats like, long minute) {
        MinuteStats m = new MinuteStats();
        m.tenant = like.tenant;
        m.environment = like.environment;
        m.service = like.service;
        m.peer = like.peer;
        m.server = like.server;
        m.minute = minute;
        return m;
    }
}
