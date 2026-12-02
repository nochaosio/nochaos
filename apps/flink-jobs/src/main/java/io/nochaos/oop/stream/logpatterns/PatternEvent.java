package io.nochaos.oop.stream.logpatterns;

/** A "new" or "surge" event of a template, written to log_pattern_events. */
public class PatternEvent {
    public String tenant = "";
    public String id = "";
    public String kind = "";
    /** Epoch ms: when the template was first seen ("new") or the minute that surged ("surge"). */
    public long at;
    /** JSON object with the evidence (counts, shares, template). */
    public String detail = "{}";

    public PatternEvent() {}

    public PatternEvent(String tenant, String id, String kind, long at, String detail) {
        this.tenant = tenant;
        this.id = id;
        this.kind = kind;
        this.at = at;
        this.detail = detail;
    }
}
