package io.nochaos.oop.stream.logpatterns;

/**
 * One log record, already masked: only the masked first line of the body
 * leaves the decoder, never the raw text. A Flink POJO.
 */
public class LogLine {
    public String tenant = "";
    public String environment = "";
    public String service = "";
    /** Masked first line of the body. */
    public String text = "";
    /** Lines in the body (1 for a single line). */
    public int lines = 1;
    /** Severity bucket: error, warn, info, debug or unset. */
    public String severity = "unset";
    /** Serialized size of the log record, the cost unit. */
    public long bytes;
    /** Event time, epoch ms. */
    public long ts;

    public LogLine() {}

    /** Key of the Drain state: tenant, environment, service. */
    public String key() {
        return io.nochaos.oop.stream.common.Keys.of(tenant, environment, service);
    }
}
