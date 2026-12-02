package io.nochaos.oop.stream.deploy;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.nochaos.oop.stream.common.Keys;
import io.nochaos.oop.stream.common.SpanRecord;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.apache.flink.api.common.functions.OpenContext;
import org.apache.flink.api.common.state.MapState;
import org.apache.flink.api.common.state.MapStateDescriptor;
import org.apache.flink.api.common.state.ValueState;
import org.apache.flink.api.common.state.ValueStateDescriptor;
import org.apache.flink.metrics.Counter;
import org.apache.flink.streaming.api.functions.KeyedProcessFunction;
import org.apache.flink.util.Collector;

/**
 * Deployment regression per (tenant, environment, service): detects a new
 * service.version, follows its rollout and compares every operation with the
 * previous version (baseline before the deploy and concurrent during the
 * rollout), with verdicts at 5, 15 and 30 minutes ({@link Verdicts}). Design in
 * docs/architecture.md#deployment-regression.
 */
public class DeployTracker extends KeyedProcessFunction<String, SpanRecord, DeploymentUpdate> {
    public static final String IN_PROGRESS = "in_progress";
    public static final String COMPLETED = "completed";
    public static final String ROLLED_BACK = "rolled_back";

    static final long MINUTE = 60_000L;
    static final long FLUSH_MS = MINUTE;
    static final long LATENESS_MS = 10 * MINUTE;
    /** Baseline: the previous version in this window before the deploy, in slots of {@link #SLOT_MS}. */
    static final long BASELINE_MS = 30 * MINUTE;
    static final long SLOT_MS = 5 * MINUTE;
    /**
     * Version prefix of the baseline entries frozen when a deployment starts: the
     * previous version's part of the slot the deploy falls in. The prefix
     * cannot occur in a real version string.
     */
    static final String PRE_DEPLOY = "\u0001pre:";
    /** Event-time offsets of the checkpoints; the last one is final. */
    static final long[] CHECKPOINTS_MS = {5 * MINUTE, 15 * MINUTE, 30 * MINUTE};
    /** Wait this long past a checkpoint for slightly late spans before judging it. */
    static final long GRACE_MS = MINUTE;
    /**
     * Event time only moves while the service sends spans. After this long
     * without any, the clock advances with processing time, so a deployment
     * followed by silence still gets its verdicts from the data it had.
     */
    static final long QUIET_MS = 2 * MINUTE;
    /** A version absent this long is gone (rollout completed or rolled back). */
    static final long GONE_MS = 5 * MINUTE;
    /** Rollout tracking ends after this much event time... */
    static final long MAX_TRACK_MS = 2 * 60 * MINUTE;
    /** ...or this much processing time (a service that went silent). */
    static final long MAX_TRACK_PROC_MS = 3 * 60 * MINUTE;
    /** Without spans this long, minute rows and baselines are dropped. */
    static final long IDLE_MS = 60 * MINUTE;
    /** Without spans this long, the service's state (known versions) is dropped. */
    static final long META_TTL_MS = 30L * 24 * 60 * MINUTE;

    static final int MAX_VERSIONS = 20;
    static final int MAX_OPS = 100;
    /** Spans needed before a new version counts as a deployment (a fresh state may see a canary mid-way). */
    static final long MIN_PRIOR_SPANS = 100;

    static final String ROLE_CANDIDATE = "candidate";
    static final String ROLE_CONCURRENT = "concurrent";

    private static final ObjectMapper JSON = new ObjectMapper();

    private transient ValueState<ServiceMeta> meta;
    private transient MapState<Long, MinuteRow> minutes;
    /** Keys.of(slotStart, version, operation) -> stats. */
    private transient MapState<String, OpStats> baseline;
    /** Per minute, version and operation, for the last two slots only: see freezeDeploySlot. */
    private transient MapState<String, OpStats> head;
    /** Keys.of(role, minute since the start, operation) -> stats of the tracked deployment. */
    private transient MapState<String, OpStats> compare;
    /** operation -> verdict at the latest checkpoint. */
    private transient MapState<String, OpVerdict> verdicts;
    /** operation -> processing time last seen (bounds operations per service). */
    private transient MapState<String, Long> ops;

    private transient Counter late;
    private transient Counter opsOverflow;
    private transient Counter deployments;

    @Override
    public void open(OpenContext ctx) {
        var rc = getRuntimeContext();
        meta = rc.getState(new ValueStateDescriptor<>("deploy-meta", ServiceMeta.class));
        minutes = rc.getMapState(new MapStateDescriptor<>("deploy-minutes", Long.class, MinuteRow.class));
        baseline = rc.getMapState(new MapStateDescriptor<>("deploy-baseline", String.class, OpStats.class));
        head = rc.getMapState(new MapStateDescriptor<>("deploy-baseline-head", String.class, OpStats.class));
        compare = rc.getMapState(new MapStateDescriptor<>("deploy-compare", String.class, OpStats.class));
        verdicts = rc.getMapState(new MapStateDescriptor<>("deploy-verdicts", String.class, OpVerdict.class));
        ops = rc.getMapState(new MapStateDescriptor<>("deploy-ops", String.class, Long.class));
        var g = rc.getMetricGroup();
        late = g.counter("oopDeploySpansLate");
        opsOverflow = g.counter("oopDeployOpsOverflow");
        deployments = g.counter("oopDeployments");
    }

    static long minuteOf(long ts) { return Math.floorDiv(ts, MINUTE) * MINUTE; }

    static long slotOf(long ts) { return Math.floorDiv(ts, SLOT_MS) * SLOT_MS; }

    /**
     * Minute of a span since the start of the tracked deployment (0..29), or -1
     * past the final checkpoint. A new-version span slightly before the start
     * (out of order) counts in minute 0.
     */
    static int minuteSince(long ts, long start) {
        long d = Math.max(0, ts - start);
        return d >= CHECKPOINTS_MS[CHECKPOINTS_MS.length - 1] ? -1 : (int) (d / MINUTE);
    }

    @Override
    public void processElement(SpanRecord s, Context ctx, Collector<DeploymentUpdate> out) throws Exception {
        if (!s.isServerSide() || s.serviceVersion.isEmpty()) return;
        long now = ctx.timerService().currentProcessingTime();
        ServiceMeta m = meta.value();
        if (m == null) {
            m = new ServiceMeta();
            m.tenant = s.tenant;
            m.environment = s.environment;
            m.service = s.service;
        }
        long ts = s.startMs();
        if (m.eventClock > 0 && ts < m.eventClock - LATENESS_MS) {
            late.inc();
            return;
        }
        m.eventClock = Math.max(m.eventClock, ts);
        m.lastActivity = now;
        String version = s.serviceVersion;
        double ms = s.durationMs();

        String op = admitOperation(m, s.operation(), now);

        if (!m.versions.containsKey(version)) {
            if (!m.versions.isEmpty() && m.totalSpans >= MIN_PRIOR_SPANS) {
                startDeployment(m, version, ts, now, out);
            }
            m.versions.put(version, ts);
            evictVersions(m, version);
        } else if (m.versions.get(version) < ts) {
            m.versions.put(version, ts);
        }
        m.totalSpans++;

        long minute = minuteOf(ts);
        MinuteRow row = minutes.get(minute);
        if (row == null) row = new MinuteRow();
        row.add(version, MAX_VERSIONS, ms, s.error);
        minutes.put(minute, row);

        if (op != null) {
            String bk = Keys.of(Long.toString(slotOf(ts)), version, op);
            OpStats b = baseline.get(bk);
            if (b == null) b = new OpStats();
            b.add(ms, s.error);
            baseline.put(bk, b);
            String hk = Keys.of(Long.toString(minuteOf(ts)), version, op);
            OpStats h = head.get(hk);
            if (h == null) h = new OpStats();
            h.add(ms, s.error);
            head.put(hk, h);
        }

        ServiceMeta.Deployment d = m.deployment;
        if (d != null && !d.verdictFinal()) {
            // The previous version after the start is concurrent traffic; minutes in which the
            // new version did not serve (after a rollback, say) are left out when judging.
            String role = version.equals(d.version) ? ROLE_CANDIDATE
                    : version.equals(d.previous) && ts >= d.startedAt ? ROLE_CONCURRENT : null;
            int since = minuteSince(ts, d.startedAt);
            if (role != null && since >= 0) {
                if (op == null) {
                    d.opsOverflow++;
                } else {
                    String ck = Keys.of(role, Integer.toString(since), op);
                    OpStats c = compare.get(ck);
                    if (c == null) c = new OpStats();
                    c.add(ms, s.error);
                    compare.put(ck, c);
                }
            }
        }

        if (m.nextFlush == 0) {
            m.nextFlush = now + FLUSH_MS;
            ctx.timerService().registerProcessingTimeTimer(m.nextFlush);
        }
        meta.update(m);
    }

    /** The operation if it is (or now becomes) one of the service's bounded set; null on overflow. */
    private String admitOperation(ServiceMeta m, String op, long now) throws Exception {
        Long seen = ops.get(op);
        if (seen == null) {
            if (m.opsCount >= MAX_OPS) {
                opsOverflow.inc();
                return null;
            }
            ops.put(op, now);
            m.opsCount++;
        } else if (now - seen >= MINUTE) {
            ops.put(op, now);
        }
        return op;
    }

    /** Keeps at most MAX_VERSIONS versions, dropping the least recently seen (never the tracked ones). */
    static void evictVersions(ServiceMeta m, String keep) {
        while (m.versions.size() > MAX_VERSIONS) {
            String oldest = null;
            long oldestTs = Long.MAX_VALUE;
            for (Map.Entry<String, Long> e : m.versions.entrySet()) {
                String v = e.getKey();
                if (v.equals(keep)) continue;
                if (m.deployment != null && (v.equals(m.deployment.version) || v.equals(m.deployment.previous))) continue;
                if (e.getValue() < oldestTs) {
                    oldestTs = e.getValue();
                    oldest = v;
                }
            }
            if (oldest == null) return;
            m.versions.remove(oldest);
        }
    }

    private void startDeployment(ServiceMeta m, String version, long ts, long now, Collector<DeploymentUpdate> out) throws Exception {
        if (m.deployment != null) {
            // A newer version supersedes the one being tracked: close it with what it has.
            finish(m, m.deployment, now, true, out);
        }
        ServiceMeta.Deployment d = new ServiceMeta.Deployment();
        d.version = version;
        d.previous = dominantVersion(m, version, ts);
        d.id = Keys.id(m.tenant, m.environment, m.service, version);
        d.startedAt = ts;
        d.detectedAt = now;
        m.deployment = d;
        freezeDeploySlot(d);
        deployments.inc();
    }

    /**
     * The baseline sums whole slots before the deploy's slot, which leaves out
     * the 0 to 5 most recent minutes of the previous version: a service that
     * only served those minutes would get no baseline and an inconclusive
     * verdict. The per-minute head of the current slot fills the gap exactly:
     * the previous version's complete minutes of the deploy's slot, before the
     * deploy's own minute (that minute mixes traffic from before and after the
     * deploy and stays out). They are copied under their own
     * key, which the baseline includes for the deploy's slot only.
     */
    private void freezeDeploySlot(ServiceMeta.Deployment d) throws Exception {
        long slot = slotOf(d.startedAt);
        long deployMinute = minuteOf(d.startedAt);
        Map<String, OpStats> frozen = new HashMap<>();
        for (Map.Entry<String, OpStats> e : head.entries()) {
            List<String> k = Keys.split(e.getKey());
            long minute = Long.parseLong(k.get(0));
            if (minute < slot || minute >= deployMinute || !k.get(1).equals(d.previous)) continue;
            frozen.computeIfAbsent(Keys.of(Long.toString(slot), PRE_DEPLOY + d.previous, k.get(2)), x -> new OpStats()).merge(e.getValue());
        }
        for (Map.Entry<String, OpStats> e : frozen.entrySet()) baseline.put(e.getKey(), e.getValue());
    }

    /** The version that served most of the last GONE_MS before ts; else the most recently seen one. */
    String dominantVersion(ServiceMeta m, String exclude, long ts) throws Exception {
        Map<String, Long> n = new HashMap<>();
        for (Map.Entry<Long, MinuteRow> e : minutes.entries()) {
            if (e.getKey() < minuteOf(ts) - GONE_MS || e.getKey() > ts) continue;
            for (Map.Entry<String, OpStats> v : e.getValue().versions.entrySet()) {
                if (!v.getKey().equals(exclude) && !v.getKey().equals(MinuteRow.OTHER)) n.merge(v.getKey(), v.getValue().count, Long::sum);
            }
        }
        String best = "";
        long bestN = -1;
        for (Map.Entry<String, Long> e : n.entrySet()) {
            if (e.getValue() > bestN || (e.getValue() == bestN && e.getKey().compareTo(best) < 0)) {
                best = e.getKey();
                bestN = e.getValue();
            }
        }
        if (!best.isEmpty()) return best;
        long last = Long.MIN_VALUE;
        for (Map.Entry<String, Long> e : m.versions.entrySet()) {
            if (!e.getKey().equals(exclude) && e.getValue() > last) {
                last = e.getValue();
                best = e.getKey();
            }
        }
        return best;
    }

    @Override
    public void onTimer(long at, OnTimerContext ctx, Collector<DeploymentUpdate> out) throws Exception {
        ServiceMeta m = meta.value();
        if (m == null) return;
        if (at == m.cleanupAt && m.nextFlush == 0) {
            if (at - m.lastActivity >= META_TTL_MS) {
                clearAll();
            }
            return;
        }
        if (at != m.nextFlush) return; // a stale timer
        m.nextFlush = 0;
        boolean idle = at - m.lastActivity >= IDLE_MS;

        ServiceMeta.Deployment d = m.deployment;
        if (d != null) {
            boolean force = at - d.detectedAt >= MAX_TRACK_PROC_MS;
            progress(m, d, at, force, out);
        }
        prune(m);

        if (idle && m.deployment == null) {
            minutes.clear();
            baseline.clear();
            head.clear();
            compare.clear();
            verdicts.clear();
            ops.clear();
            m.opsCount = 0;
            m.cleanupAt = m.lastActivity + META_TTL_MS;
            ctx.timerService().registerProcessingTimeTimer(m.cleanupAt);
        } else {
            m.nextFlush = at + FLUSH_MS;
            ctx.timerService().registerProcessingTimeTimer(m.nextFlush);
        }
        meta.update(m);
    }

    private void clearAll() {
        meta.clear();
        minutes.clear();
        baseline.clear();
        head.clear();
        compare.clear();
        verdicts.clear();
        ops.clear();
    }

    /** Drops minute rows, baseline slots and idle operations nobody needs any more. */
    private void prune(ServiceMeta m) throws Exception {
        long clock = m.eventClock;
        long minuteCut = minuteOf(clock) - BASELINE_MS - LATENESS_MS;
        long slotCut = slotOf(clock) - BASELINE_MS - LATENESS_MS - SLOT_MS;
        if (m.deployment != null) {
            minuteCut = Math.min(minuteCut, minuteOf(m.deployment.startedAt) - BASELINE_MS);
            slotCut = Math.min(slotCut, slotOf(m.deployment.startedAt) - BASELINE_MS - SLOT_MS);
        }
        for (Iterator<Long> it = minutes.keys().iterator(); it.hasNext(); ) {
            if (it.next() < minuteCut) it.remove();
        }
        for (Iterator<String> it = baseline.keys().iterator(); it.hasNext(); ) {
            if (Long.parseLong(Keys.split(it.next()).get(0)) < slotCut) it.remove();
        }
        long headCut = slotOf(clock) - SLOT_MS;
        for (Iterator<String> it = head.keys().iterator(); it.hasNext(); ) {
            if (Long.parseLong(Keys.split(it.next()).get(0)) < headCut) it.remove();
        }
        if (m.deployment == null) {
            // Operations unseen for a day leave the bounded set (only between deployments,
            // so a tracked deployment never loses an operation mid-way).
            long proc = m.lastActivity;
            int removed = 0;
            for (Iterator<Map.Entry<String, Long>> it = ops.iterator(); it.hasNext(); ) {
                if (proc - it.next().getValue() >= 24 * 60 * MINUTE) {
                    it.remove();
                    removed++;
                }
            }
            m.opsCount = Math.max(0, m.opsCount - removed);
        }
    }

    /** Checkpoints, rollout status and the absolute update of the tracked deployment. */
    void progress(ServiceMeta m, ServiceMeta.Deployment d, long now, boolean force, Collector<DeploymentUpdate> out) throws Exception {
        long clock = effectiveClock(m, now);
        while (!d.verdictFinal() && clock >= d.startedAt + CHECKPOINTS_MS[d.checkpoints] + GRACE_MS) {
            evaluate(m, d, d.checkpoints);
            d.checkpoints++;
        }
        d.newShare = newShare(m, d);
        if (d.status.equals(IN_PROGRESS)) {
            long newLast = m.versions.getOrDefault(d.version, d.startedAt);
            long prevLast = m.versions.getOrDefault(d.previous, 0L);
            if (clock - newLast >= GONE_MS && prevLast > newLast) {
                d.status = ROLLED_BACK;
                d.endedAt = clock;
            } else if (clock - prevLast >= GONE_MS && clock - d.startedAt >= GONE_MS) {
                d.status = COMPLETED;
                d.endedAt = clock;
            } else if (clock - d.startedAt >= MAX_TRACK_MS) {
                d.status = newLast >= prevLast ? COMPLETED : ROLLED_BACK;
                d.endedAt = clock;
            }
        }
        if (force) {
            finish(m, d, now, false, out);
            return;
        }
        out.collect(update(m, d));
        if (!d.status.equals(IN_PROGRESS) && d.verdictFinal()) {
            compare.clear();
            verdicts.clear();
            m.deployment = null;
        }
    }

    /**
     * Ends tracking now: the final verdict with what was collected and a
     * status from the traffic (a superseded deployment counts as completed
     * when it was serving, rolled back otherwise).
     */
    private void finish(ServiceMeta m, ServiceMeta.Deployment d, long now, boolean superseded, Collector<DeploymentUpdate> out) throws Exception {
        if (!d.verdictFinal()) {
            evaluate(m, d, CHECKPOINTS_MS.length - 1);
            d.verdictAt = Math.min(d.verdictAt, m.eventClock);
            d.checkpoints = CHECKPOINTS_MS.length;
        }
        d.newShare = newShare(m, d);
        if (d.status.equals(IN_PROGRESS)) {
            long newLast = m.versions.getOrDefault(d.version, d.startedAt);
            long prevLast = m.versions.getOrDefault(d.previous, 0L);
            d.status = superseded || newLast >= prevLast ? COMPLETED : ROLLED_BACK;
            d.endedAt = m.eventClock;
        }
        out.collect(update(m, d));
        compare.clear();
        verdicts.clear();
        m.deployment = null;
    }

    /** The service's event time, advanced by processing time once it has been quiet for {@link #QUIET_MS}. */
    static long effectiveClock(ServiceMeta m, long now) {
        long quiet = now - m.lastActivity;
        return quiet >= QUIET_MS ? m.eventClock + quiet : m.eventClock;
    }

    /** Share of the new version in the last complete minute (the current one when that is empty). */
    double newShare(ServiceMeta m, ServiceMeta.Deployment d) throws Exception {
        long cur = minuteOf(m.eventClock);
        for (long minute : new long[] {cur - MINUTE, cur}) {
            if (minute < minuteOf(d.startedAt)) continue;
            MinuteRow r = minutes.get(minute);
            if (r == null || r.total() == 0) continue;
            OpStats n = r.versions.get(d.version);
            return n == null ? 0 : (double) n.count / r.total();
        }
        return d.newShare;
    }

    /**
     * The three sides of every operation: baseline, concurrent and candidate, the
     * last two up to the given checkpoint, concurrent only in minutes where the
     * new version served as well.
     */
    Map<String, OpStats[]> sides(ServiceMeta.Deployment d, int checkpoint) throws Exception {
        long limit = CHECKPOINTS_MS[checkpoint] / MINUTE;
        Set<String> served = new HashSet<>();
        for (String key : compare.keys()) {
            List<String> k = Keys.split(key);
            if (k.get(0).equals(ROLE_CANDIDATE)) served.add(k.get(1));
        }
        Map<String, OpStats[]> out = new TreeMap<>();
        long from = slotOf(d.startedAt) - BASELINE_MS, to = slotOf(d.startedAt);
        for (Map.Entry<String, OpStats> e : baseline.entries()) {
            List<String> k = Keys.split(e.getKey());
            long slot = Long.parseLong(k.get(0));
            boolean before = slot >= from && slot < to && k.get(1).equals(d.previous);
            boolean frozen = slot == to && k.get(1).equals(PRE_DEPLOY + d.previous);
            if (!before && !frozen) continue;
            out.computeIfAbsent(k.get(2), x -> empty())[0].merge(e.getValue());
        }
        for (Map.Entry<String, OpStats> e : compare.entries()) {
            List<String> k = Keys.split(e.getKey());
            if (Integer.parseInt(k.get(1)) >= limit) continue;
            boolean concurrent = k.get(0).equals(ROLE_CONCURRENT);
            if (concurrent && !served.contains(k.get(1))) continue;
            int side = concurrent ? 1 : 2;
            out.computeIfAbsent(k.get(2), x -> empty())[side].merge(e.getValue());
        }
        return out;
    }

    private static OpStats[] empty() { return new OpStats[] {new OpStats(), new OpStats(), new OpStats()}; }

    /** Judges every operation with the data up to the checkpoint and stores the verdicts. */
    void evaluate(ServiceMeta m, ServiceMeta.Deployment d, int checkpoint) throws Exception {
        List<Verdicts.Result> results = new ArrayList<>();
        verdicts.clear();
        for (Map.Entry<String, OpStats[]> e : sides(d, checkpoint).entrySet()) {
            OpStats[] s = e.getValue();
            Verdicts.Result r = Verdicts.judge(s[0], s[1], s[2]);
            results.add(r);
            verdicts.put(e.getKey(), OpVerdict.of(r));
        }
        d.verdict = Verdicts.combine(results);
        d.comparison = Verdicts.dominantComparison(results);
        d.verdictAt = d.startedAt + CHECKPOINTS_MS[checkpoint];
    }

    DeploymentUpdate update(ServiceMeta m, ServiceMeta.Deployment d) throws Exception {
        DeploymentUpdate u = new DeploymentUpdate();
        u.tenant = m.tenant;
        u.environment = m.environment;
        u.service = m.service;
        u.id = d.id;
        u.version = d.version;
        u.previousVersion = d.previous;
        u.startedAt = d.startedAt;
        u.lastSeen = m.versions.getOrDefault(d.version, d.startedAt);
        u.status = d.status;
        u.verdict = d.verdict;
        u.verdictAt = d.checkpoints > 0 ? d.verdictAt : 0;
        u.comparison = d.comparison;
        u.newShare = d.newShare;

        OpStats[] totals = empty();
        Map<String, Integer> counts = new TreeMap<>();
        for (Map.Entry<String, OpStats[]> e : sides(d, CHECKPOINTS_MS.length - 1).entrySet()) {
            OpStats[] s = e.getValue();
            for (int i = 0; i < 3; i++) totals[i].merge(s[i]);
            OpVerdict v = d.checkpoints > 0 ? verdicts.get(e.getKey()) : null;
            DeploymentUpdate.Op op = new DeploymentUpdate.Op();
            op.operation = e.getKey();
            op.baseline = json(s[0].toJson());
            op.concurrent = json(s[1].toJson());
            op.candidate = json(s[2].toJson());
            // An operation first seen after the latest checkpoint has no verdict yet.
            op.verdict = v == null ? Verdicts.PENDING : v.verdict;
            op.reasons = v == null ? new ArrayList<>() : v.reasons;
            if (v != null && !v.comparison.equals(Verdicts.NONE)) {
                op.reasons = new ArrayList<>(op.reasons);
                op.reasons.add(0, "compared with " + v.comparison);
            }
            counts.merge(op.verdict, 1, Integer::sum);
            u.ops.add(op);
        }
        Map<String, Object> sum = new LinkedHashMap<>();
        sum.put("baseline", totals[0].toJson());
        sum.put("concurrent", totals[1].toJson());
        sum.put("candidate", totals[2].toJson());
        sum.put("operations", u.ops.size());
        sum.put("verdicts", counts);
        sum.put("checkpoint_min", d.checkpoints == 0 ? 0 : CHECKPOINTS_MS[d.checkpoints - 1] / MINUTE);
        sum.put("final", d.verdictFinal());
        sum.put("ended_at", d.endedAt);
        sum.put("ops_overflow", d.opsOverflow);
        sum.put("timeline", timeline(m, d));
        u.summary = json(sum);
        return u;
    }

    /** Per minute from BASELINE_MS before the deploy: new, previous and other versions. */
    List<Map<String, Object>> timeline(ServiceMeta m, ServiceMeta.Deployment d) throws Exception {
        long from = minuteOf(d.startedAt) - BASELINE_MS;
        long to = m.eventClock;
        TreeMap<Long, MinuteRow> rows = new TreeMap<>();
        for (Map.Entry<Long, MinuteRow> e : minutes.entries()) {
            if (e.getKey() >= from && e.getKey() <= to) rows.put(e.getKey(), e.getValue());
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map.Entry<Long, MinuteRow> e : rows.entrySet()) {
            OpStats nv = new OpStats(), pv = new OpStats();
            long other = 0;
            for (Map.Entry<String, OpStats> v : e.getValue().versions.entrySet()) {
                if (v.getKey().equals(d.version)) nv.merge(v.getValue());
                else if (v.getKey().equals(d.previous)) pv.merge(v.getValue());
                else other += v.getValue().count;
            }
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("t", e.getKey() / 1000);
            p.put("new_count", nv.count);
            p.put("new_errors", nv.errors);
            p.put("new_p95_ms", OpStats.round(nv.p95(), 3));
            p.put("prev_count", pv.count);
            p.put("prev_errors", pv.errors);
            p.put("prev_p95_ms", OpStats.round(pv.p95(), 3));
            p.put("other_count", other);
            out.add(p);
        }
        return out;
    }

    static String json(Object o) {
        try {
            return JSON.writeValueAsString(o);
        } catch (JsonProcessingException e) {
            return "{}";
        }
    }
}
