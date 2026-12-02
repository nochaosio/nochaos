package io.nochaos.oop.stream.schema;

import io.nochaos.oop.stream.common.Semconv;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.function.Consumer;

/**
 * The learned schema of one subject (tenant, environment, service, signal,
 * subject) and the judgement of its changes. Pure logic, no Flink: the keyed
 * function {@link SchemaLearner} keeps one of these in state.
 *
 * <p>Learning: for {@link #LEARN_MS} of event time from the first record (and
 * at least {@link #MIN_LEARN_RECORDS} records) every attribute key seen joins
 * the schema silently, with its most frequent type. Afterwards every
 * event-time minute is judged when the next minute starts:
 * <ul>
 *   <li>attribute_added: a key not in the schema;</li>
 *   <li>semconv_rename: an added key that is the deprecated (or stable) name of
 *       a key in the schema, per {@link Semconv#RENAMES};</li>
 *   <li>type_changed: most of a minute's values of a key have another type;</li>
 *   <li>attribute_removed: a key that was carried in at least half of the
 *       subject's active minutes, for at least {@link #REMOVED_MINUTES} of them,
 *       and is then absent from {@link #REMOVED_MINUTES} consecutive minutes in
 *       which the subject kept sending (silent when its rename partner is
 *       present: that completes the rename);</li>
 *   <li>deprecated_attribute: a deprecated semantic convention name in use,
 *       once per subject and name;</li>
 *   <li>limit_reached: more than {@link #MAX_ATTRS} attribute keys, once.</li>
 * </ul>
 * and every {@link #CARD_WINDOW_MS} window: cardinality_jump, when the distinct
 * values of a key in the window exceed 10 times its baseline and 1000.
 *
 * <p>The baseline is the current learned schema, not a frozen first-seen one:
 * a reported addition, type or cardinality becomes part of it, and removed
 * keys drop out (relearning). Acknowledging a change in the API is the human
 * approval record; it does not feed back into the job.
 */
public class SubjectSchema {
    static final long LEARN_MS = 10 * 60_000L;
    static final long MIN_LEARN_RECORDS = 10;
    static final int REMOVED_MINUTES = 15;
    static final double REMOVED_MIN_SHARE = 0.5;
    /** Keys that do not qualify for attribute_removed leave the schema silently after this long unseen. */
    static final long OPTIONAL_EXPIRE_MS = 6 * 3600_000L;
    static final long CARD_WINDOW_MS = 10 * 60_000L;
    static final long CARD_FACTOR = 10;
    static final long CARD_MIN = 1000;
    /** A window up to this factor over the baseline raises it (normal growth); above, it is ignored until a jump. */
    static final long CARD_ACCEPT = 3;
    /** A key flapping between types is reported at most this often (its type still follows). */
    static final long TYPE_REPORT_EVERY_MS = 3600_000L;
    static final int MAX_ATTRS = 128;
    static final int MAX_DEPRECATED = 64;

    public String tenant = "";
    public String environment = "";
    public String service = "";
    public String signal = "";
    public String subject = "";
    /** Event time (epoch ms) of the first and last record. */
    public long firstSeen;
    public long lastSeen;
    public long records;
    public boolean learned;
    /** Open event-time minute (-1: none) and its records. */
    public long minute = -1;
    public long minuteRecords;
    /** Open cardinality window (-1: none). */
    public long cardWindow = -1;
    public long overflow;
    public boolean limitReported;
    public HashSet<String> deprecatedReported = new HashSet<>();
    public HashMap<String, AttrState> attrs = new HashMap<>();
    /** Processing-time bookkeeping of the keyed function. */
    public long lastProcessed;
    public long flushAt;

    public SubjectSchema() {}

    /** One attribute key of the schema. A POJO. */
    public static class AttrState {
        public String scope = "";
        public String name = "";
        public String type = "";
        public long firstSeen;
        public long lastSeen;
        /** Active minutes of the subject since the key appeared, those that carried it, and the current absence run. */
        public int activeMinutes;
        public int presentMinutes;
        public int absentMinutes;
        /** Seen after learning and not yet reported. */
        public boolean pending;
        public HashMap<String, Long> minuteTypes = new HashMap<>();
        public long minuteCount;
        public byte[] sketch;
        public long lastCardinality;
        public long baseline;
        public int cardWindows;
        public long lastTypeReport = Long.MIN_VALUE;

        public AttrState() {}
    }

    /** Adds an observation; closes the previous minute (and cardinality window) first when it is newer. */
    public void add(Observation o, Consumer<SchemaChange> out) {
        if (records == 0) {
            tenant = o.tenant;
            environment = o.environment;
            service = o.service;
            signal = o.signal;
            subject = o.subject;
            firstSeen = o.minTs;
            lastSeen = o.maxTs;
        }
        if (minute >= 0 && o.minute > minute) closeMinute(out);
        if (minute < 0 || o.minute > minute) minute = o.minute;
        long w = Math.floorDiv(o.minute, CARD_WINDOW_MS) * CARD_WINDOW_MS;
        if (cardWindow >= 0 && w > cardWindow) closeCardWindow(out);
        if (cardWindow < 0 || w > cardWindow) cardWindow = w;

        records += o.records;
        minuteRecords += o.records;
        firstSeen = Math.min(firstSeen, o.minTs);
        lastSeen = Math.max(lastSeen, o.maxTs);
        for (Observation.Attr oa : o.attrs.values()) {
            String key = Observation.Attr.key(oa.scope, oa.name);
            AttrState a = attrs.get(key);
            if (a == null) {
                if (attrs.size() >= MAX_ATTRS) {
                    overflow++;
                    continue;
                }
                a = new AttrState();
                a.scope = oa.scope;
                a.name = oa.name;
                a.type = Observation.Attr.dominant(oa.types);
                a.firstSeen = o.minTs;
                a.pending = learned;
                attrs.put(key, a);
            }
            a.firstSeen = Math.min(a.firstSeen, o.minTs);
            a.lastSeen = Math.max(a.lastSeen, o.maxTs);
            a.minuteCount += oa.count;
            for (var t : oa.types.entrySet()) a.minuteTypes.merge(t.getKey(), t.getValue(), Long::sum);
            if (oa.sketch != null) {
                if (a.sketch == null) a.sketch = Sketch.create();
                Sketch.merge(a.sketch, oa.sketch);
            }
        }
    }

    /** Judges the open minute. */
    void closeMinute(Consumer<SchemaChange> out) {
        long start = minute, end = minute + 60_000L;
        List<AttrState> sorted = sorted();
        for (AttrState a : sorted) {
            a.activeMinutes = Math.min(a.activeMinutes + 1, 1_000_000);
            if (a.minuteCount > 0) {
                a.presentMinutes = Math.min(a.presentMinutes + 1, 1_000_000);
                a.absentMinutes = 0;
            } else {
                a.absentMinutes++;
            }
        }
        if (!learned) {
            for (AttrState a : sorted) {
                if (a.minuteCount > 0) a.type = Observation.Attr.dominant(a.minuteTypes);
            }
            learned = lastSeen - firstSeen >= LEARN_MS && records >= MIN_LEARN_RECORDS;
            if (learned) governance(sorted, start, end, out);
            resetMinute();
            return;
        }
        for (AttrState a : sorted) {
            if (a.minuteCount > 0) {
                if (a.pending) {
                    a.pending = false;
                    AttrState partner = renamePartner(a);
                    if (partner != null) {
                        out.accept(change(SchemaChange.SEMCONV_RENAME, a, partner.name, a.name, start, end));
                    } else {
                        out.accept(change(SchemaChange.ADDED, a, "", a.type, start, end));
                    }
                    continue;
                }
                String t = Observation.Attr.dominant(a.minuteTypes);
                if (!t.equals(a.type) && a.minuteTypes.getOrDefault(t, 0L) * 2 > a.minuteCount) {
                    String old = a.type;
                    a.type = t;
                    if (a.lastTypeReport == Long.MIN_VALUE || start - a.lastTypeReport >= TYPE_REPORT_EVERY_MS) {
                        a.lastTypeReport = start;
                        out.accept(change(SchemaChange.TYPE_CHANGED, a, old, t, start, end));
                    }
                }
                continue;
            }
            double share = (double) a.presentMinutes / Math.max(1, a.activeMinutes - a.absentMinutes);
            if (a.absentMinutes >= REMOVED_MINUTES && a.presentMinutes >= REMOVED_MINUTES && share >= REMOVED_MIN_SHARE) {
                attrs.remove(Observation.Attr.key(a.scope, a.name));
                AttrState partner = renamePartner(a);
                if (partner == null || partner.absentMinutes > 0) {
                    out.accept(change(SchemaChange.REMOVED, a, a.type, "", start, end));
                }
            } else if (lastSeen - a.lastSeen >= OPTIONAL_EXPIRE_MS) {
                attrs.remove(Observation.Attr.key(a.scope, a.name));
            }
        }
        governance(sorted, start, end, out);
        resetMinute();
    }

    /** Deprecated names and the attribute-key limit: reported once, from the end of learning on. */
    private void governance(List<AttrState> sorted, long start, long end, Consumer<SchemaChange> out) {
        for (AttrState a : sorted) {
            if (a.minuteCount == 0) continue;
            String stable = Semconv.RENAMES.get(a.name);
            if (stable == null || deprecatedReported.size() >= MAX_DEPRECATED || !deprecatedReported.add(a.name)) continue;
            out.accept(change(SchemaChange.DEPRECATED, a, a.name, stable.equals(a.name) ? "" : stable, start, end));
        }
        if (overflow > 0 && !limitReported) {
            limitReported = true;
            out.accept(SchemaChange.of(tenant, environment, service, signal, subject, SchemaChange.LIMIT_REACHED, "", "",
                    "", MAX_ATTRS + " attribute keys per subject", start, end));
        }
    }

    /** Judges the distinct values of every key in the closing cardinality window. */
    void closeCardWindow(Consumer<SchemaChange> out) {
        long start = cardWindow, end = cardWindow + CARD_WINDOW_MS;
        for (AttrState a : sorted()) {
            if (a.sketch == null) continue;
            long est = Sketch.estimate(a.sketch);
            a.sketch = null;
            a.lastCardinality = est;
            // A key that appeared in the middle of the window saw only part of it: no baseline from it.
            if (a.firstSeen >= start + 60_000L) continue;
            long base = Math.max(a.baseline, 1);
            if (!learned || a.cardWindows == 0) {
                a.baseline = Math.max(a.baseline, est);
            } else if (est > CARD_MIN && est > CARD_FACTOR * base) {
                out.accept(change(SchemaChange.CARDINALITY_JUMP, a, Long.toString(a.baseline), Long.toString(est), start, end));
                a.baseline = est; // relearn: the new level is the schema now
            } else if (est <= CARD_ACCEPT * base) {
                a.baseline = Math.max(a.baseline, est);
            }
            a.cardWindows++;
        }
    }

    /** The key's semantic convention counterpart present in the schema (deprecated <-> stable), or null. */
    AttrState renamePartner(AttrState a) {
        String stable = Semconv.RENAMES.get(a.name);
        if (stable != null && !stable.equals(a.name)) {
            AttrState p = attrs.get(Observation.Attr.key(a.scope, stable));
            if (p != null && !p.pending) return p;
        }
        for (var e : Semconv.RENAMES.entrySet()) {
            if (e.getValue().equals(a.name) && !e.getKey().equals(a.name)) {
                AttrState p = attrs.get(Observation.Attr.key(a.scope, e.getKey()));
                if (p != null && !p.pending) return p;
            }
        }
        return null;
    }

    /** The current schema as absolute rows. */
    public AttributeSnapshot snapshot() {
        AttributeSnapshot s = new AttributeSnapshot();
        s.tenant = tenant;
        s.environment = environment;
        s.service = service;
        s.signal = signal;
        s.subject = subject;
        for (AttrState a : sorted()) {
            AttributeSnapshot.Row r = new AttributeSnapshot.Row();
            r.scope = a.scope;
            r.attribute = a.name;
            r.valueType = a.type;
            r.cardinality = Math.max(a.lastCardinality, Sketch.estimate(a.sketch));
            r.firstSeen = a.firstSeen;
            r.lastSeen = a.lastSeen;
            s.rows.add(r);
        }
        return s;
    }

    private SchemaChange change(String kind, AttrState a, String oldValue, String newValue, long start, long end) {
        return SchemaChange.of(tenant, environment, service, signal, subject, kind, a.scope, a.name, oldValue, newValue, start, end);
    }

    private void resetMinute() {
        minuteRecords = 0;
        for (AttrState a : attrs.values()) {
            a.minuteTypes.clear();
            a.minuteCount = 0;
        }
    }

    /** Attributes in a stable order (scope, name), so changes come out deterministically. */
    private List<AttrState> sorted() {
        List<AttrState> l = new ArrayList<>(attrs.values());
        l.sort((x, y) -> x.scope.equals(y.scope) ? x.name.compareTo(y.name) : x.scope.compareTo(y.scope));
        return l;
    }
}
