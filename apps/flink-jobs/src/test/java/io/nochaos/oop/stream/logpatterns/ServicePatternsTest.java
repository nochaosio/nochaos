package io.nochaos.oop.stream.logpatterns;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.nochaos.oop.stream.common.Keys;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class ServicePatternsTest {
    static final long T0 = 1_791_000_000_000L - (1_791_000_000_000L % 60_000);
    static final long MIN = 60_000;

    private final Settings s = new Settings();
    private final List<PatternEvent> events = new ArrayList<>();
    private final List<PatternSnapshot> snaps = new ArrayList<>();

    static LogLine line(String text, long ts) {
        return line(text, ts, "info");
    }

    static LogLine line(String text, long ts, String sev) {
        LogLine l = new LogLine();
        l.tenant = "t1";
        l.environment = "production";
        l.service = "checkout";
        l.text = Masker.mask(text);
        l.ts = ts;
        l.bytes = 100;
        l.severity = sev;
        return l;
    }

    private ServicePatterns sp() {
        return new ServicePatterns("t1", "production", "checkout");
    }

    private void add(ServicePatterns p, LogLine l) {
        p.add(l, s, events::add, snaps::add);
    }

    private void flush(ServicePatterns p) {
        p.flush(s, events::add, snaps::add);
    }

    @Test
    void templatesLearnedDuringTheLearningPeriodAreNotNew() {
        ServicePatterns p = sp();
        add(p, line("order 1 created", T0));
        add(p, line("payment declined for card 4111111111111111", T0 + 5 * MIN));
        assertTrue(events.isEmpty());
        add(p, line("OOMKilled worker 7 exceeded memory", T0 + 16 * MIN));
        assertEquals(1, events.size());
        PatternEvent e = events.get(0);
        assertEquals("new", e.kind);
        assertEquals(T0 + 16 * MIN, e.at);
        assertTrue(e.detail.contains("OOMKilled worker <num> exceeded memory"));
        // A second line of the same template is not new again.
        add(p, line("OOMKilled worker 9 exceeded memory", T0 + 17 * MIN));
        assertEquals(1, events.size());
        flush(p);
        PatternSnapshot oom = snaps.stream().filter(x -> x.template.startsWith("OOMKilled")).findFirst().orElseThrow();
        assertEquals(T0 + 16 * MIN + s.newForMs, oom.newUntil);
        assertEquals(2, oom.total);
    }

    @Test
    void idIsStableWhenTheTemplateGeneralizes() {
        ServicePatterns p = sp();
        add(p, line("shipping to Lisbon today", T0));
        String id = p.patterns.get(0).id;
        assertEquals(Keys.id("t1", "production", "checkout", "shipping to Lisbon today"), id);
        add(p, line("shipping to Porto today", T0 + 1000));
        assertEquals(1, p.patterns.size());
        assertEquals("shipping to <*> today", p.patterns.get(0).template);
        assertEquals(id, p.patterns.get(0).id);
        // Different tenant, environment or service never share an id.
        assertNotEquals(id, Keys.id("t2", "production", "checkout", "shipping to Lisbon today"));
    }

    @Test
    void examplesAreMasked() {
        ServicePatterns p = sp();
        add(p, line("login ok for bob@corp.io from 10.1.1.1", T0));
        flush(p);
        assertEquals("login ok for <email> from <ip>", snaps.get(0).example);
    }

    @Test
    void countsMinutesBytesAndDominantSeverity() {
        ServicePatterns p = sp();
        add(p, line("payment failed code 5", T0 + 1000, "error"));
        add(p, line("payment failed code 6", T0 + 2000, "error"));
        add(p, line("payment failed code 7", T0 + MIN + 1000, "warn"));
        flush(p);
        assertEquals(1, snaps.size());
        PatternSnapshot x = snaps.get(0);
        assertEquals(3, x.total);
        assertEquals(300, x.bytes);
        assertEquals("error", x.severity);
        assertEquals(2, x.minuteStarts.length);
        assertEquals(T0, x.minuteStarts[0]);
        assertEquals(2, x.minuteCounts[0]);
        assertEquals(200, x.minuteBytes[0]);
        assertEquals(1, x.minuteCounts[1]);
        // Nothing changed: nothing flushed.
        snaps.clear();
        flush(p);
        assertTrue(snaps.isEmpty());
    }

    @Test
    void lateLinesTrainButDoNotReopenOldMinutes() {
        ServicePatterns p = sp();
        add(p, line("tick 1", T0 + 30 * MIN));
        flush(p);
        add(p, line("tick 2", T0)); // 30 minutes behind the service clock
        assertEquals(1, p.late);
        assertEquals(2, p.patterns.get(0).total);
        assertFalse(p.minutes.containsKey(T0));
    }

    @Test
    void evictsTheLeastRecentlySeenAndRemembersIt() {
        s.maxTemplates = 2;
        ServicePatterns p = sp();
        add(p, line("alpha one", T0));
        add(p, line("beta two", T0 + 1000));
        add(p, line("alpha one", T0 + 2000)); // alpha is now the most recent
        add(p, line("gamma three", T0 + 3000)); // evicts beta
        assertEquals(2, p.patterns.size());
        assertEquals(List.of("alpha one", "gamma three"), p.templates());
        assertEquals(1, p.evicted);
        // Its unflushed counts were emitted before it went.
        assertEquals("beta two", snaps.get(0).template);
        // After the learning period, beta coming back is not "new".
        add(p, line("beta two", T0 + 20 * MIN));
        assertTrue(events.stream().noneMatch(e -> e.kind.equals("new")));
        assertEquals(2, p.patterns.size());
    }

    /** Feeds `minutes` minutes of steady traffic: each template gets its count per minute. */
    private void steady(ServicePatterns p, long fromMinute, int minutes, int perMinuteA, int perMinuteB, int perMinuteC) {
        for (int m = 0; m < minutes; m++) {
            long base = T0 + (fromMinute + m) * MIN;
            for (int i = 0; i < perMinuteA; i++) add(p, line("GET /cart returned in " + i + " ms", base + i));
            for (int i = 0; i < perMinuteB; i++) add(p, line("cache lookup for key " + i, base + 1000 + i));
            for (int i = 0; i < perMinuteC; i++) add(p, line("retrying payment call attempt " + i, base + 2000 + i));
            flush(p);
        }
    }

    @Test
    void serviceWideTrafficIncreaseIsNotASurge() {
        ServicePatterns p = sp();
        steady(p, 0, 20, 50, 30, 5);
        steady(p, 20, 10, 500, 300, 50); // ten times the traffic, same mix
        assertTrue(events.stream().noneMatch(e -> e.kind.equals("surge")), events.toString());
    }

    @Test
    void aTemplateGrowingFasterThanItsServiceSurgesOncePerEpisode() {
        ServicePatterns p = sp();
        steady(p, 0, 20, 50, 30, 2);
        steady(p, 20, 5, 50, 30, 60); // retries jump from ~2% to ~43% of the volume
        steady(p, 25, 20, 50, 30, 2);
        steady(p, 45, 3, 50, 30, 60); // second episode
        steady(p, 48, 3, 50, 30, 2);
        List<PatternEvent> surges = events.stream().filter(e -> e.kind.equals("surge")).toList();
        assertEquals(2, surges.size(), surges.toString());
        PatternEvent first = surges.get(0);
        assertEquals(T0 + 20 * MIN, first.at);
        assertTrue(first.detail.contains("\"count\":60"), first.detail);
        assertTrue(first.detail.contains("retrying payment call attempt <num>"));
        assertEquals(T0 + 45 * MIN, surges.get(1).at);
    }

    @Test
    void aReplayGivesTheSameOutput() {
        List<LogLine> input = new ArrayList<>();
        for (int m = 0; m < 30; m++) {
            for (int i = 0; i < 20; i++) input.add(line("GET /cart " + i + " ok", T0 + m * MIN + i));
            if (m > 16) input.add(line("novel failure in module " + m, T0 + m * MIN + 500));
        }
        String a = run(input);
        String b = run(input);
        assertEquals(a, b);
        assertTrue(a.contains("new"));
    }

    private String run(List<LogLine> input) {
        events.clear();
        snaps.clear();
        ServicePatterns p = sp();
        int n = 0;
        for (LogLine l : input) {
            add(p, l);
            if (++n % 25 == 0) flush(p);
        }
        flush(p);
        StringBuilder sb = new StringBuilder();
        for (PatternEvent e : events) sb.append(e.kind).append(e.id).append(e.at).append(e.detail).append('\n');
        for (PatternSnapshot x : snaps) sb.append(x.id).append(x.total).append(java.util.Arrays.toString(x.minuteCounts)).append('\n');
        return sb.toString();
    }
}
