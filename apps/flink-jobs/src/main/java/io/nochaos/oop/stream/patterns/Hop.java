package io.nochaos.oop.stream.patterns;

/** One service of a cascade chain. A Flink POJO. */
public class Hop {
    public String service = "";
    /** When its error spike started (ms, 10 s resolution). */
    public long startedAt;
    /** Peak error rate of the spike. */
    public double errorRate;
    /** Error rate before the spike. */
    public double baselineRate;
    /** "server" when measured on its own SERVER spans, "calls" when on the calls its caller made to it. */
    public String source = "";

    public Hop() {}

    public static Hop of(String service, Series s, String source) {
        Hop h = new Hop();
        h.service = service;
        h.startedAt = s.spikeStartMs >= 0 ? s.spikeStartMs : Math.max(0, s.spikeStart);
        h.errorRate = s.spikePeak;
        h.baselineRate = s.spikeBaseline;
        h.source = source;
        return h;
    }
}
