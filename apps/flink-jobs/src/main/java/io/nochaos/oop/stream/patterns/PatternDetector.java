package io.nochaos.oop.stream.patterns;

import io.nochaos.oop.stream.common.Keys;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.flink.api.common.functions.OpenContext;
import org.apache.flink.api.common.state.MapState;
import org.apache.flink.api.common.state.MapStateDescriptor;
import org.apache.flink.api.common.state.ValueState;
import org.apache.flink.api.common.state.ValueStateDescriptor;
import org.apache.flink.api.common.typeinfo.TypeInformation;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.metrics.Counter;
import org.apache.flink.streaming.api.functions.KeyedProcessFunction;
import org.apache.flink.util.Collector;

/**
 * Stage two: keyed by (tenant, environment), reads the final minutes of
 * every series of the environment and finds the three patterns:
 *
 * <ul>
 *   <li><b>retry storm</b> per (caller, callee, operation): enough requests
 *       retried, and retries a large share of the calls, in one minute;</li>
 *   <li><b>circuit breaker</b> per (caller, callee): an explicit open state on
 *       the spans ("confirmed"), or the shape error burst, drop of calls,
 *       recovery ({@link Series#step}), "likely" when the caller kept serving
 *       its own traffic and the calls came back, else "suspected";</li>
 *   <li><b>cascade</b>: a callee's error spike, then within
 *       {@link Thresholds#CASCADE_WINDOW_MS} its caller's spike on the calls to
 *       it and on its own requests; followed down to
 *       {@link Thresholds#CASCADE_MAX_HOPS} hops to name the root suspect.</li>
 * </ul>
 *
 * <p>Each occurrence is one {@link Episode} (one row), updated while evidence
 * keeps coming and resolved after {@link Thresholds#QUIET_MINUTES} minutes of
 * the environment's clock without any. The environment's clock is the latest
 * minute received, so a replay resolves episodes the same way as live
 * traffic. State per environment is bounded (series, episodes, watched edges,
 * neighbours) with overflow counters, and dropped when the environment goes
 * quiet.
 */
public class PatternDetector extends KeyedProcessFunction<String, MinuteStats, Episode> {
    public static final long TICK_MS = 20_000;
    public static final int MAX_SERIES = 4_000;
    public static final int MAX_EPISODES = 200;
    public static final int MAX_WATCHED = 256;
    public static final int MAX_NEIGHBOURS = 64;
    public static final int MAX_GAP_MINUTES = 15;
    public static final long SERIES_TTL_MS = 30 * Thresholds.MINUTE_MS;
    public static final long SWEEP_MS = 5 * Thresholds.MINUTE_MS;
    /** Wall-clock silence after which open episodes are resolved (the environment stopped sending). */
    public static final long IDLE_RESOLVE_MS = 5 * Thresholds.MINUTE_MS;
    /** Wall-clock silence after which the environment's state is dropped. */
    public static final long IDLE_CLEAR_MS = 30 * Thresholds.MINUTE_MS;

    /** Bookkeeping of one environment. A Flink POJO. */
    public static class Meta {
        public String tenant = "";
        public String environment = "";
        public long clock = Long.MIN_VALUE;
        public long lastActivity;
        public long lastSweep;
        public long timer;
        public int series;
        public int episodes;
        /** Edges whose breaker shape is in progress: they are zero-filled when they go silent. */
        public List<String> watching = new ArrayList<>();
    }

    /** Who a service calls and who calls it. A Flink POJO. */
    public static class Neighbours {
        public List<String> callers = new ArrayList<>();
        public List<String> callees = new ArrayList<>();
        public long lastMinute;
    }

    private transient ValueState<Meta> meta;
    private transient MapState<String, Series> series;
    private transient MapState<String, Neighbours> neighbours;
    private transient MapState<String, Episode> episodes;
    private transient Counter late;
    private transient Counter seriesOverflow;
    private transient Counter episodeOverflow;

    @Override
    public void open(OpenContext ctx) {
        var rc = getRuntimeContext();
        meta = rc.getState(new ValueStateDescriptor<>("patterns-meta", TypeInformation.of(Meta.class)));
        series = rc.getMapState(new MapStateDescriptor<>("patterns-series", Types.STRING, TypeInformation.of(Series.class)));
        neighbours = rc.getMapState(new MapStateDescriptor<>("patterns-neighbours", Types.STRING, TypeInformation.of(Neighbours.class)));
        episodes = rc.getMapState(new MapStateDescriptor<>("patterns-episodes", Types.STRING, TypeInformation.of(Episode.class)));
        late = rc.getMetricGroup().counter("oopPatternsLateMinutes");
        seriesOverflow = rc.getMetricGroup().counter("oopPatternsSeriesOverflow");
        episodeOverflow = rc.getMetricGroup().counter("oopPatternsEpisodeOverflow");
    }

    static String serverKey(String service) { return Keys.of("S", service); }

    static String edgeKey(String caller, String callee) { return Keys.of("E", caller, callee); }

    @Override
    public void processElement(MinuteStats r, Context ctx, Collector<Episode> out) throws Exception {
        long now = ctx.timerService().currentProcessingTime();
        Meta m = meta.value();
        if (m == null) {
            m = new Meta();
            m.tenant = r.tenant;
            m.environment = r.environment;
            m.lastSweep = now;
        }
        m.lastActivity = now;
        m.clock = Math.max(m.clock, r.minute);

        String key = r.server ? serverKey(r.service) : edgeKey(r.service, r.peer);
        Series s = series.get(key);
        if (s == null) {
            if (m.series >= MAX_SERIES) {
                seriesOverflow.inc();
                meta.update(m);
                return;
            }
            s = Series.of(r.service, r.peer, r.server);
            m.series++;
        }
        if (r.minute <= s.lastMinute) {
            late.inc();
            meta.update(m);
            return;
        }
        if (!r.server) link(r.service, r.peer, r.minute);
        fill(m, key, s, r.minute, out);
        handle(m, key, s, r, out);
        series.put(key, s);
        cascades(m, r, out);

        if (m.timer == 0) {
            m.timer = now + TICK_MS;
            ctx.timerService().registerProcessingTimeTimer(m.timer);
        }
        meta.update(m);
    }

    /** Zero-fills the minutes a series did not report before {@code upTo} (nothing was called). */
    private void fill(Meta m, String key, Series s, long upTo, Collector<Episode> out) throws Exception {
        if (s.lastMinute == Long.MIN_VALUE) return;
        long from = Math.max(s.lastMinute + Thresholds.MINUTE_MS, upTo - MAX_GAP_MINUTES * Thresholds.MINUTE_MS);
        for (long mm = from; mm < upTo; mm += Thresholds.MINUTE_MS) {
            MinuteStats empty = new MinuteStats();
            empty.tenant = m.tenant;
            empty.environment = m.environment;
            empty.service = s.service;
            empty.peer = s.peer;
            empty.server = s.server;
            empty.minute = mm;
            handle(m, key, s, empty, out);
        }
    }

    /** One minute of one series: baseline and spike, then storms and breakers for CLIENT edges. */
    private void handle(Meta m, String key, Series s, MinuteStats r, Collector<Episode> out) throws Exception {
        s.observe(r.minute, r.calls, r.errors, firstFailingSlot(r));
        if (!r.errorTraces.isEmpty()) s.errorTraces = new ArrayList<>(r.errorTraces);
        if (r.server) return;
        storms(m, r, out);
        breaker(m, key, s, r, out);
    }

    static int firstFailingSlot(MinuteStats r) {
        for (int i = 0; i < Thresholds.SLOTS; i++) {
            int c = r.slotCalls[i], e = r.slotErrors[i];
            if (c > 0 && e > 0 && e / (double) c >= Thresholds.SPIKE_MIN_RATE) return i;
        }
        return -1;
    }

    private void storms(Meta m, MinuteStats r, Collector<Episode> out) throws Exception {
        for (OpStats op : r.ops) {
            boolean storm = op.calls >= Thresholds.MIN_CALLS
                    && op.retriedParents >= Thresholds.STORM_MIN_RETRIED_PARENTS
                    && op.retryRatio() >= Thresholds.STORM_MIN_RETRY_RATIO;
            if (!storm) continue;
            String k = Episode.key(Episode.RETRY_STORM, r.service, r.peer, op.operation);
            Episode e = open(m, k, Episode.RETRY_STORM, r.service, r.peer, op.operation, r.minute);
            if (e == null) continue;
            for (int i = 0; i < e.attempts.length; i++) e.attempts[i] += op.attempts[i];
            e.calls += op.calls;
            e.errors += op.errors;
            e.parents += op.parents;
            e.retriedParents += op.retriedParents;
            e.retryCalls += op.retryCalls;
            e.resends += op.resends;
            e.peakRetryRatio = Math.max(e.peakRetryRatio, op.retryRatio());
            e.peakAttempts = Math.max(e.peakAttempts, op.attemptsPerRetried());
            Episode.Point p = e.point(r.minute);
            p.calls = op.calls;
            p.errors = op.errors;
            p.retries = Math.max(op.retryCalls, op.resends);
            e.sample(op.retryTraces);
            // Explicit resend counts confirm the retries; sibling attempts only make them likely.
            e.raise(op.resends > 0 ? Episode.CONFIRMED : Episode.LIKELY);
            e.seen(r.minute);
            save(k, e, out);
        }
    }

    private void breaker(Meta m, String key, Series s, MinuteStats r, Collector<Episode> out) throws Exception {
        boolean open = false, recovered = false;
        for (int i = 0; i < Thresholds.SLOTS; i++) {
            Series.Signal sig = s.step(r.minute + i * Thresholds.SLOT_MS, r.slotCalls[i], r.slotErrors[i]);
            if (sig == Series.Signal.OPENED || sig == Series.Signal.OPEN) open = true;
            if (sig == Series.Signal.RECOVERED) recovered = true;
        }
        if (s.phase != Series.PHASE_NONE) {
            if (!m.watching.contains(key) && m.watching.size() < MAX_WATCHED) m.watching.add(key);
        } else {
            m.watching.remove(key);
        }
        String k = Episode.key(Episode.CIRCUIT_BREAKER, r.service, r.peer, "");
        if (r.breakerOpen > 0) {
            Episode e = open(m, k, Episode.CIRCUIT_BREAKER, r.service, r.peer, "", r.minute);
            if (e != null) {
                e.explicitOpenCalls += r.breakerOpen;
                e.raise(Episode.CONFIRMED);
                minute(e, r);
                save(k, e, out);
            }
        }
        if (!open && !recovered) return;
        Episode e = open(m, k, Episode.CIRCUIT_BREAKER, r.service, r.peer, "", Thresholds.minuteOf(s.burstStart));
        if (e == null) return;
        e.inferred = true;
        e.errorRateBefore = s.burstCalls == 0 ? 0 : s.burstErrors / (double) s.burstCalls;
        e.callsPerMinBefore = s.preBase * Thresholds.SLOTS;
        e.callsPerMinDuring = s.openCallsPerMinute();
        e.burstStartMs = s.burstStart;
        e.openStartMs = s.openStart;
        if (recovered) e.recoveredAtMs = s.recoveredAt;
        e.callerTrafficRatio = callerTraffic(s.service, s.burstStart, s.openStart);
        if (e.recoveredAtMs > 0 && e.callerTrafficRatio >= Thresholds.CALLER_CONTINUES_RATIO) e.raise(Episode.LIKELY);
        minute(e, r);
        save(k, e, out);
    }

    private static void minute(Episode e, MinuteStats r) {
        Episode.Point p = e.point(r.minute);
        p.calls = r.calls;
        p.errors = r.errors;
        e.sample(r.errorTraces);
        e.seen(r.minute);
    }

    /**
     * The caller's own requests in the minute the calls dropped, over its
     * usual rate before the burst; -1 when the caller has no SERVER spans or
     * no history (the check cannot be made, the confidence stays suspected).
     */
    double callerTraffic(String caller, long burstStart, long openStart) throws Exception {
        Series sv = series.get(serverKey(caller));
        if (sv == null) return -1;
        double before = sv.meanCallsBefore(Thresholds.minuteOf(burstStart));
        if (before <= 0) return -1;
        Series.Point during = sv.at(Thresholds.minuteOf(openStart));
        if (during == null) return -1;
        return during.calls / before;
    }

    private void cascades(Meta m, MinuteStats r, Collector<Episode> out) throws Exception {
        Set<List<String>> pairs = new LinkedHashSet<>();
        Neighbours n = neighbours.get(r.service);
        if (!r.server) pairs.add(List.of(r.service, r.peer));
        if (n != null) {
            if (r.server) for (String c : n.callees) pairs.add(List.of(r.service, c));
            for (String c : n.callers) pairs.add(List.of(c, r.service));
        }
        for (List<String> p : pairs) cascade(m, p.get(0), p.get(1), out);
    }

    /** Evaluates "the errors of callee spread to caller"; opens or extends the episode. */
    void cascade(Meta m, String caller, String callee, Collector<Episode> out) throws Exception {
        Series sa = series.get(serverKey(caller));
        Series eab = series.get(edgeKey(caller, callee));
        if (sa == null || eab == null || !sa.spiking() || !eab.spiking()) return;
        Hop calleeHop = calleeHop(callee, eab);
        long cs = calleeHop.startedAt;
        long as = sa.spikeStartMs;
        if (as < cs || as - cs > Thresholds.CASCADE_WINDOW_MS) return;
        Set<String> visited = new HashSet<>(List.of(caller, callee));
        List<Hop> hops = new ArrayList<>(below(callee, cs, 1, visited));
        hops.add(calleeHop);
        hops.add(Hop.of(caller, sa, "server"));
        String k = Episode.key(Episode.CASCADE, caller, callee, "");
        Episode e = open(m, k, Episode.CASCADE, caller, callee, "", Thresholds.minuteOf(hops.get(0).startedAt));
        if (e == null) return;
        if (hops.size() >= e.hops.size()) e.hops = hops;
        e.lagMs = as - cs;
        e.raise("server".equals(calleeHop.source) && as > cs ? Episode.LIKELY : Episode.SUSPECTED);
        Series.Point p = sa.at(sa.spikeLast);
        if (p != null) {
            Episode.Point ep = e.point(p.minute);
            ep.calls = p.calls;
            ep.errors = p.errors;
        }
        e.sample(eab.errorTraces);
        e.sample(sa.errorTraces);
        e.seen(Math.max(sa.spikeLast, eab.spikeLast));
        save(k, e, out);
    }

    /** The callee's spike: on its own SERVER spans when it has them and they spike, else on the calls made to it. */
    private Hop calleeHop(String callee, Series edge) throws Exception {
        Series sb = series.get(serverKey(callee));
        if (sb != null && sb.spiking()) return Hop.of(callee, sb, "server");
        return Hop.of(callee, edge, "calls");
    }

    /** Deeper hops below {@code service} whose spikes started before it, root first. */
    private List<Hop> below(String service, long startMs, int depth, Set<String> visited) throws Exception {
        if (depth >= Thresholds.CASCADE_MAX_HOPS) return List.of();
        Neighbours n = neighbours.get(service);
        if (n == null) return List.of();
        Hop best = null;
        for (String c : n.callees) {
            if (visited.contains(c)) continue;
            Series e = series.get(edgeKey(service, c));
            if (e == null || !e.spiking()) continue;
            Hop h = calleeHop(c, e);
            if (h.startedAt <= startMs && startMs - h.startedAt <= Thresholds.CASCADE_WINDOW_MS
                    && (best == null || h.startedAt < best.startedAt)) {
                best = h;
            }
        }
        if (best == null) return List.of();
        visited.add(best.service);
        List<Hop> out = new ArrayList<>(below(best.service, best.startedAt, depth + 1, visited));
        out.add(best);
        return out;
    }

    private void link(String caller, String callee, long minute) throws Exception {
        Neighbours a = neighbours.get(caller);
        if (a == null) a = new Neighbours();
        if (!a.callees.contains(callee) && a.callees.size() < MAX_NEIGHBOURS) a.callees.add(callee);
        a.lastMinute = Math.max(a.lastMinute, minute);
        neighbours.put(caller, a);
        Neighbours b = neighbours.get(callee);
        if (b == null) b = new Neighbours();
        if (!b.callers.contains(caller) && b.callers.size() < MAX_NEIGHBOURS) b.callers.add(caller);
        b.lastMinute = Math.max(b.lastMinute, minute);
        neighbours.put(callee, b);
    }

    /** The open episode of a pattern, or a new one starting at {@code startMinute}; null when the environment is at its cap. */
    private Episode open(Meta m, String k, String kind, String caller, String callee, String op, long startMinute) throws Exception {
        Episode e = episodes.get(k);
        if (e != null) return e;
        if (m.episodes >= MAX_EPISODES) {
            episodeOverflow.inc();
            return null;
        }
        m.episodes++;
        return Episode.start(m.tenant, m.environment, kind, caller, callee, op, startMinute);
    }

    private void save(String k, Episode e, Collector<Episode> out) throws Exception {
        Evidence.describe(e);
        episodes.put(k, e);
        out.collect(e);
    }

    @Override
    public void onTimer(long ts, OnTimerContext ctx, Collector<Episode> out) throws Exception {
        Meta m = meta.value();
        if (m == null) return;
        m.timer = 0;

        // Edges in the middle of a breaker shape that went silent: nothing was called.
        for (String key : new ArrayList<>(m.watching)) {
            Series s = series.get(key);
            if (s == null) {
                m.watching.remove(key);
                continue;
            }
            if (s.lastMinute < m.clock) {
                fill(m, key, s, m.clock, out);
                series.put(key, s);
            }
            if (s.phase == Series.PHASE_NONE) m.watching.remove(key);
        }

        boolean idle = ts - m.lastActivity >= IDLE_RESOLVE_MS;
        List<String> done = new ArrayList<>();
        for (Map.Entry<String, Episode> en : episodes.entries()) {
            Episode e = en.getValue();
            if (idle || m.clock - e.lastSeenMinute >= Thresholds.QUIET_MINUTES * Thresholds.MINUTE_MS) {
                e.resolve(e.recoveredAtMs > 0 ? e.recoveredAtMs : e.lastSeen);
                Evidence.describe(e);
                out.collect(e);
                done.add(en.getKey());
            }
        }
        for (String k : done) episodes.remove(k);
        m.episodes = Math.max(0, m.episodes - done.size());

        if (ts - m.lastSweep >= SWEEP_MS) {
            m.lastSweep = ts;
            sweep(m);
        }
        if (ts - m.lastActivity >= IDLE_CLEAR_MS && m.episodes == 0) {
            meta.clear();
            series.clear();
            neighbours.clear();
            episodes.clear();
            return;
        }
        m.timer = ts + TICK_MS;
        ctx.timerService().registerProcessingTimeTimer(m.timer);
        meta.update(m);
    }

    /** Forgets series and neighbours not seen for {@link #SERIES_TTL_MS} of the environment's clock. */
    private void sweep(Meta m) throws Exception {
        long cutoff = m.clock - SERIES_TTL_MS;
        List<String> gone = new ArrayList<>();
        for (Map.Entry<String, Series> en : series.entries()) {
            if (en.getValue().lastMinute < cutoff && !m.watching.contains(en.getKey())) gone.add(en.getKey());
        }
        for (String k : gone) series.remove(k);
        m.series = Math.max(0, m.series - gone.size());
        List<String> stale = new ArrayList<>();
        for (Map.Entry<String, Neighbours> en : neighbours.entries()) {
            if (en.getValue().lastMinute < cutoff) stale.add(en.getKey());
        }
        for (String k : stale) neighbours.remove(k);
    }
}
