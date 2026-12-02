package io.nochaos.oop.stream.patterns;

import java.util.ArrayList;
import java.util.List;

/**
 * What the detector remembers of one series (a caller's calls to one callee,
 * or a service's own requests): a short history, an error-rate baseline with
 * the current spike, and for CLIENT edges the circuit breaker shape over 10 s
 * slots. Pure logic, no Flink, so every transition is unit tested. A Flink POJO.
 */
public class Series {
    public static final int HISTORY_MINUTES = 15;

    public static final int PHASE_NONE = 0;
    public static final int PHASE_BURST = 1;
    public static final int PHASE_OPEN = 2;

    /** One past minute. */
    public static class Point {
        public long minute;
        public long calls;
        public long errors;

        public Point() {}

        Point(long minute, long calls, long errors) {
            this.minute = minute;
            this.calls = calls;
            this.errors = errors;
        }
    }

    public String service = "";
    public String peer = "";
    public boolean server;
    public long lastMinute = Long.MIN_VALUE;
    public List<Point> history = new ArrayList<>();
    public List<String> errorTraces = new ArrayList<>();

    // Error-rate baseline (EWMA of healthy minutes) and the current spike.
    public double baseRate;
    public int baseSamples;
    /** Minute the current spike started, -1 when not spiking. */
    public long spikeStart = -1;
    /** Start of the spike refined to its first failing 10 s slot. */
    public long spikeStartMs = -1;
    public long spikeLast = -1;
    public double spikePeak;
    public double spikeBaseline;
    public int calm;

    // Circuit breaker shape (CLIENT edges).
    public double slotBase;
    public int slotBaseSamples;
    public int phase;
    public long burstStart;
    public long burstCalls;
    public long burstErrors;
    /** Usual calls per slot before the burst: what a drop is measured against. */
    public double preBase;
    public long dropStart;
    public int dropSlots;
    public long openStart;
    public int openSlots;
    public long openCalls;
    public long recoveredAt;

    public Series() {}

    public static Series of(String service, String peer, boolean server) {
        Series s = new Series();
        s.service = service;
        s.peer = peer;
        s.server = server;
        return s;
    }

    public boolean spiking() { return spikeStart >= 0; }

    public double errorRate(long minute) {
        Point p = at(minute);
        return p == null || p.calls == 0 ? 0 : p.errors / (double) p.calls;
    }

    public Point at(long minute) {
        for (Point p : history) if (p.minute == minute) return p;
        return null;
    }

    /** Mean calls a minute over the remembered minutes strictly before {@code minute} (zero-filled ones included). */
    public double meanCallsBefore(long minute) {
        long sum = 0;
        int n = 0;
        for (Point p : history) {
            if (p.minute < minute) {
                sum += p.calls;
                n++;
            }
        }
        return n == 0 ? -1 : sum / (double) n;
    }

    /**
     * Folds one minute into the history and the spike tracker. Returns true
     * when the minute is part of a spike. {@code firstErrorSlot} refines the
     * start of a new spike to 10 s (-1 when unknown).
     */
    public boolean observe(long minute, long calls, long errors, int firstErrorSlot) {
        lastMinute = minute;
        history.add(new Point(minute, calls, errors));
        while (history.size() > HISTORY_MINUTES) history.remove(0);
        double rate = calls == 0 ? 0 : errors / (double) calls;
        boolean spike = baseSamples >= Thresholds.SPIKE_WARMUP_MINUTES && Thresholds.isSpike(calls, errors, rate, baseRate);
        if (spike) {
            if (spikeStart < 0) {
                spikeStart = minute;
                spikeStartMs = minute + Math.max(0, firstErrorSlot) * Thresholds.SLOT_MS;
                spikePeak = rate;
                spikeBaseline = baseRate;
            }
            spikeLast = minute;
            spikePeak = Math.max(spikePeak, rate);
            calm = 0;
            return true;
        }
        if (spikeStart >= 0) {
            if (++calm >= Thresholds.SPIKE_CALM_MINUTES) {
                spikeStart = -1;
                spikeStartMs = -1;
                calm = 0;
            }
            return false;
        }
        // During warm-up, a minute that already looks like a spike is not learned as normal.
        boolean suspicious = baseSamples > 0 && Thresholds.isSpike(calls, errors, rate, baseRate);
        if (calls >= Thresholds.MIN_CALLS && !suspicious) {
            baseRate = baseSamples == 0 ? rate : 0.8 * baseRate + 0.2 * rate;
            baseSamples++;
        }
        return false;
    }

    /** What one 10 s slot did to the breaker shape. */
    public enum Signal { NONE, BURST, OPENED, OPEN, RECOVERED, EXPIRED }

    /**
     * One 10 s slot of CLIENT calls. The inferred breaker shape is an error
     * burst, then calls dropping to at most {@link Thresholds#DROP_RATIO} of
     * their usual rate for {@link Thresholds#DROP_MIN_SLOTS} slots, then calls
     * back and mostly succeeding. Retry storms and plain outages do not match:
     * in both the calls keep coming.
     */
    public Signal step(long slotStart, int calls, int errors) {
        double rate = calls == 0 ? 0 : errors / (double) calls;
        boolean failing = calls > 0 && errors >= 2 && rate >= Thresholds.BURST_ERROR_RATE;
        switch (phase) {
            case PHASE_NONE -> {
                if (failing) {
                    phase = PHASE_BURST;
                    burstStart = slotStart;
                    burstCalls = calls;
                    burstErrors = errors;
                    preBase = slotBase;
                    dropSlots = 0;
                    return Signal.BURST;
                }
                slotBase = slotBaseSamples == 0 ? calls : 0.9 * slotBase + 0.1 * calls;
                slotBaseSamples++;
                return Signal.NONE;
            }
            case PHASE_BURST -> {
                boolean observable = burstErrors >= Thresholds.BURST_MIN_ERRORS
                        && preBase >= Thresholds.MIN_SLOT_BASELINE && slotBaseSamples >= 6;
                if (observable && calls <= Thresholds.DROP_RATIO * preBase) {
                    if (dropSlots == 0) dropStart = slotStart;
                    if (++dropSlots >= Thresholds.DROP_MIN_SLOTS) {
                        phase = PHASE_OPEN;
                        openStart = dropStart;
                        openSlots = dropSlots;
                        openCalls = 0;
                        recoveredAt = 0;
                        return Signal.OPENED;
                    }
                    return Signal.BURST;
                }
                if (failing) {
                    burstCalls += calls;
                    burstErrors += errors;
                    dropSlots = 0;
                    return Signal.BURST;
                }
                if (calls == 0 && dropSlots > 0) return Signal.BURST;
                // The errors stopped and the calls kept coming: a burst, not a breaker.
                phase = PHASE_NONE;
                dropSlots = 0;
                return Signal.NONE;
            }
            default -> {
                openSlots++;
                if (calls >= Thresholds.RECOVERY_RATIO * preBase && rate < Thresholds.BURST_ERROR_RATE) {
                    phase = PHASE_NONE;
                    recoveredAt = slotStart;
                    return Signal.RECOVERED;
                }
                openCalls += calls;
                if (openSlots >= Thresholds.OPEN_MAX_SLOTS) {
                    phase = PHASE_NONE;
                    return Signal.EXPIRED;
                }
                return Signal.OPEN;
            }
        }
    }

    /** Duration of the open (or still open) breaker in ms, measured from the drop. */
    public long openMs(long untilMs) {
        long end = recoveredAt > 0 && recoveredAt >= openStart ? recoveredAt : untilMs;
        return Math.max(0, end - openStart);
    }

    /** Mean calls a minute while the breaker was open (excluding the recovering slot). */
    public double openCallsPerMinute() {
        int slots = recoveredAt > 0 ? Math.max(1, openSlots - 1) : Math.max(1, openSlots);
        return openCalls * (Thresholds.MINUTE_MS / (double) Thresholds.SLOT_MS) / slots;
    }
}
