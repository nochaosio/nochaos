package io.nochaos.oop.stream.logpatterns;

/**
 * Absolute state of one template, written to log_patterns and
 * log_pattern_minutes. Replaying a snapshot rewrites the same rows.
 */
public class PatternSnapshot {
    public String tenant = "";
    public String environment = "";
    public String service = "";
    public String id = "";
    public String template = "";
    public String severity = "unset";
    public long firstSeen;
    public long lastSeen;
    public long total;
    public long bytes;
    /** Masked example, never the raw line. */
    public String example = "";
    public int maxLines = 1;
    /** Epoch ms until which the template is new; 0 when it is not. */
    public long newUntil;
    /** Minute starts (epoch ms) with the template's count and bytes in each. */
    public long[] minuteStarts = new long[0];
    public long[] minuteCounts = new long[0];
    public long[] minuteBytes = new long[0];

    public PatternSnapshot() {}
}
