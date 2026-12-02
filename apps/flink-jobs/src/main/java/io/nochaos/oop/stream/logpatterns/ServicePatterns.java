package io.nochaos.oop.stream.logpatterns;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.nochaos.oop.stream.common.Keys;
import io.nochaos.oop.stream.common.Semconv;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.Consumer;

/**
 * Everything the job keeps for one (tenant, environment, service): its Drain
 * templates, per-minute counts and the surge baselines. A Flink POJO kept in
 * keyed ValueState; the logic lives here so tests drive it with plain calls.
 *
 * Minutes are event time (the record's own time, bounded around the Kafka
 * time by the decoder), so a replay after a restore rebuilds the same minutes.
 * A minute is kept {@link Settings#latenessMs} behind the newest event of the
 * service; a line for an older minute still trains Drain and the totals but is
 * not counted in a minute (counted as late instead).
 *
 * Surges are judged on the template's share of the service's volume in a
 * closed minute against the template's own baseline share, so a traffic
 * increase of the whole service (every template grows together) is not a
 * surge; only a template that grows faster than its service is.
 */
public class ServicePatterns {
    static final String[] SEVERITIES = {"error", "warn", "info", "debug", "unset"};
    private static final ObjectMapper JSON = new ObjectMapper();
    static final long MINUTE = 60_000;

    /** One template with its counters. */
    public static class Pattern extends Drain.Cluster {
        public long created;
        public long firstSeen;
        public long lastSeen;
        public long total;
        public long bytes;
        /** Lines per severity bucket, in {@link #SEVERITIES} order. */
        public long[] severities = new long[SEVERITIES.length];
        public int maxLines = 1;
        /** Masked first line of the line that created the template. */
        public String example = "";
        /** Event time until which the template is flagged new; 0 when it was learned. */
        public long newUntil;
        /** Recency for LRU eviction (a counter, not a clock, so replays agree). */
        public long touched;
        /** Baseline share of the service's volume, and minutes it has been judged. */
        public double baseline;
        public int judged;
        public boolean surging;

        public Pattern() {}

        String severity() {
            // The most frequent bucket; a tie goes to the more severe one.
            int best = -1;
            for (int i = 0; i < severities.length; i++) {
                if (severities[i] > (best < 0 ? 0 : severities[best])) best = i;
            }
            return best < 0 ? "unset" : SEVERITIES[best];
        }
    }

    /** One minute of the service: all its lines, and per template {count, bytes}. */
    public static class Minute {
        public long total;
        public HashMap<String, long[]> counts = new HashMap<>();

        public Minute() {}
    }

    public String tenant = "";
    public String environment = "";
    public String service = "";
    public ArrayList<Pattern> patterns = new ArrayList<>();
    public long nextSeq = 1;
    public long tick;
    /** Event time of the earliest line seen (learning period start). */
    public long firstSeen;
    /** Newest event time seen: the service's clock. */
    public long maxSeen;
    public TreeMap<Long, Minute> minutes = new TreeMap<>();
    /** Start of the newest minute judged for surges. */
    public long judgedUpTo;
    /** Recently evicted template ids, oldest first. */
    public ArrayList<String> evictedIds = new ArrayList<>();
    /** Templates with changes not yet flushed. */
    public HashSet<String> dirty = new HashSet<>();
    /** Cumulative counters, exported as Flink metrics by the operator. */
    public long late;
    public long evicted;
    public long created;
    public long news;
    public long surges;
    /** A flush timer is registered. */
    public boolean timer;

    private transient Drain.Tree tree;

    public ServicePatterns() {}

    public ServicePatterns(String tenant, String environment, String service) {
        this.tenant = tenant;
        this.environment = environment;
        this.service = service;
    }

    static long minuteOf(long ts) {
        return ts - Math.floorMod(ts, MINUTE);
    }

    private Drain.Tree tree() {
        if (tree == null) tree = Drain.Tree.of(patterns);
        return tree;
    }

    private Pattern find(String id) {
        for (Pattern p : patterns) if (p.id.equals(id)) return p;
        return null;
    }

    /**
     * Adds one masked line. Emits a "new" event when it starts a template
     * after the learning period, and a final snapshot of any template evicted
     * to make room.
     */
    public Pattern add(LogLine l, Settings s, Consumer<PatternEvent> events, Consumer<PatternSnapshot> evictedOut) {
        long ts = l.ts;
        firstSeen = firstSeen == 0 ? ts : Math.min(firstSeen, ts);
        maxSeen = Math.max(maxSeen, ts);
        tick++;
        Drain.Match m = Drain.add(patterns, tree(), l.text, s.drain, template -> {
            String id = Keys.id(tenant, environment, service, template);
            Pattern existing = find(id);
            if (existing != null) return existing;
            Pattern p = new Pattern();
            p.id = id;
            p.seq = nextSeq++;
            p.created = ts;
            p.firstSeen = ts;
            p.lastSeen = ts;
            return p;
        });
        Pattern p = (Pattern) m.cluster();
        p.total++;
        p.bytes += l.bytes;
        p.severities[severityIndex(l.severity)]++;
        p.firstSeen = Math.min(p.firstSeen, ts);
        p.lastSeen = Math.max(p.lastSeen, ts);
        p.maxLines = Math.max(p.maxLines, Math.max(1, l.lines));
        p.touched = tick;
        if (p.example.isEmpty()) p.example = Semconv.bound(l.text, s.maxExample);
        long minute = minuteOf(ts);
        if (minute < minuteOf(maxSeen - s.latenessMs)) {
            late++;
        } else {
            Minute mi = minutes.computeIfAbsent(minute, k -> new Minute());
            mi.total++;
            long[] c = mi.counts.computeIfAbsent(p.id, k -> new long[2]);
            c[0]++;
            c[1] += l.bytes;
        }
        dirty.add(p.id);
        if (m.created()) {
            created++;
            boolean learning = ts - firstSeen < s.learningMs;
            if (!learning && !evictedIds.contains(p.id)) {
                p.newUntil = ts + s.newForMs;
                news++;
                Map<String, Object> d = new LinkedHashMap<>();
                d.put("template", p.template);
                d.put("example", p.example);
                d.put("severity", l.severity);
                events.accept(new PatternEvent(tenant, p.id, "new", ts, json(d)));
            }
        }
        if (patterns.size() > s.maxTemplates) evictOne(p, s, evictedOut);
        return p;
    }

    static int severityIndex(String sev) {
        for (int i = 0; i < SEVERITIES.length; i++) if (SEVERITIES[i].equals(sev)) return i;
        return SEVERITIES.length - 1;
    }

    /** Evicts the least recently seen template (never {@code keep}); its last counts are emitted first. */
    void evictOne(Pattern keep, Settings s, Consumer<PatternSnapshot> out) {
        Pattern lru = null;
        for (Pattern p : patterns) {
            if (p != keep && (lru == null || p.touched < lru.touched)) lru = p;
        }
        if (lru == null) return;
        if (dirty.remove(lru.id)) out.accept(snapshot(lru));
        patterns.remove(lru);
        evictedIds.remove(lru.id);
        evictedIds.add(lru.id);
        while (evictedIds.size() > s.rememberEvicted) evictedIds.remove(0);
        evicted++;
        tree = null;
    }

    /**
     * Periodic work: judges the minutes the service's clock has closed, emits
     * absolute snapshots of every template changed since the last flush, and
     * drops minutes past the lateness bound.
     */
    public void flush(Settings s, Consumer<PatternEvent> events, Consumer<PatternSnapshot> out) {
        judge(s, events);
        if (!dirty.isEmpty()) {
            for (Pattern p : patterns) {
                if (dirty.contains(p.id)) out.accept(snapshot(p));
            }
            dirty.clear();
        }
        long cutoff = minuteOf(maxSeen - s.latenessMs);
        minutes.headMap(cutoff, false).clear();
    }

    /** Judges every closed minute after {@link #judgedUpTo}, in order. */
    void judge(Settings s, Consumer<PatternEvent> events) {
        long closedBefore = maxSeen - s.closeAfterMs;
        for (Map.Entry<Long, Minute> e : minutes.tailMap(judgedUpTo, false).entrySet()) {
            long m = e.getKey();
            if (m + MINUTE > closedBefore) break;
            judgeMinute(m, e.getValue(), s, events);
            judgedUpTo = m;
        }
    }

    private void judgeMinute(long m, Minute mi, Settings s, Consumer<PatternEvent> events) {
        if (mi.total <= 0) return;
        for (Pattern p : patterns) {
            if (p.created >= m + MINUTE) continue;
            long[] c = mi.counts.get(p.id);
            long n = c == null ? 0 : c[0];
            double share = (double) n / mi.total;
            double base = p.baseline;
            if (p.judged >= s.surgeWarmupMinutes) {
                if (!p.surging && n >= s.surgeMinCount && share >= s.surgeFactor * base && share - base >= s.surgeMinDelta) {
                    p.surging = true;
                    surges++;
                    Map<String, Object> d = new LinkedHashMap<>();
                    d.put("count", n);
                    d.put("service_count", mi.total);
                    d.put("share", round(share));
                    d.put("baseline_share", round(base));
                    d.put("ratio", base > 0 ? round(share / base) : null);
                    d.put("template", p.template);
                    events.accept(new PatternEvent(tenant, p.id, "surge", m, json(d)));
                } else if (p.surging && share <= Math.max(s.surgeEndFactor * base, base + s.surgeMinDelta / 2)) {
                    p.surging = false;
                }
            }
            // A plain mean for the first 1/alpha minutes, then exponential; ten
            // times slower during a surge so an incident is not learned as normal.
            double alpha = Math.max(s.baselineAlpha, 1.0 / (p.judged + 1));
            if (p.surging) alpha /= 10;
            p.baseline += alpha * (share - base);
            p.judged++;
        }
    }

    private static double round(double v) {
        return Math.round(v * 10000) / 10000.0;
    }

    PatternSnapshot snapshot(Pattern p) {
        PatternSnapshot o = new PatternSnapshot();
        o.tenant = tenant;
        o.environment = environment;
        o.service = service;
        o.id = p.id;
        o.template = p.template;
        o.severity = p.severity();
        o.firstSeen = p.firstSeen;
        o.lastSeen = p.lastSeen;
        o.total = p.total;
        o.bytes = p.bytes;
        o.example = p.example;
        o.maxLines = p.maxLines;
        o.newUntil = p.newUntil;
        List<long[]> rows = new ArrayList<>();
        for (Map.Entry<Long, Minute> e : minutes.entrySet()) {
            long[] c = e.getValue().counts.get(p.id);
            if (c != null) rows.add(new long[] {e.getKey(), c[0], c[1]});
        }
        o.minuteStarts = new long[rows.size()];
        o.minuteCounts = new long[rows.size()];
        o.minuteBytes = new long[rows.size()];
        for (int i = 0; i < rows.size(); i++) {
            o.minuteStarts[i] = rows.get(i)[0];
            o.minuteCounts[i] = rows.get(i)[1];
            o.minuteBytes[i] = rows.get(i)[2];
        }
        return o;
    }

    static String json(Map<String, Object> m) {
        try {
            return JSON.writeValueAsString(m);
        } catch (Exception e) {
            return "{}";
        }
    }

    public List<String> templates() {
        List<String> out = new ArrayList<>();
        for (Pattern p : patterns) out.add(p.template);
        return out;
    }
}
