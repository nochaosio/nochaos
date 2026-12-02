package io.nochaos.oop.stream.insights;

/** One error span, already normalized into its group fingerprint. */
public class ErrorSample {
    public String tenant;
    public String fingerprint;
    public String environment;
    public String service;
    public String operation;
    public String type;
    public String message;
    public String stacktrace;
    public String traceId;
    public long timestamp;

    public ErrorSample() {}
}
