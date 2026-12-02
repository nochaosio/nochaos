package io.nochaos.oop.stream.usage;

/** Emitted every flush interval per tenant and signal. */
public class UsageUpdate {
    public String tenant;
    public String signal;
    public double bytesPerSec;
    public double itemsPerSec;
    public String minute;   // ISO minute bucket, e.g. 2026-10-01T12:34:00Z
    public long minuteBytes;
    public long minuteItems;
    public String day;      // yyyy-MM-dd (UTC)
    public long dayBytes;
    public long dayItems;
    public String month;    // yyyy-MM (UTC)
    public long monthBytes;
    public long at;

    public UsageUpdate() {}
}
