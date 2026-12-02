package io.nochaos.oop.stream.slo;

/** One SLI event: a slim projection of a server or consumer span. A Flink POJO. */
public class SliEvent {
    public String tenant = "";
    public String environment = "";
    public String service = "";
    public String operation = "";
    /** Event-time minute (span start), epoch ms. */
    public long minute;
    public boolean bad;
    public double durationMs;

    public SliEvent() {}
}
