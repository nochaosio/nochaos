package io.nochaos.oop.stream.logpatterns;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class DrainTest {
    private final Drain.Config cfg = new Drain.Config();
    private final List<Drain.Cluster> clusters = new ArrayList<>();
    private Drain.Tree tree = Drain.Tree.of(clusters);
    private long seq;

    private Drain.Match add(String line) {
        return Drain.add(clusters, tree, Masker.mask(line), cfg, t -> {
            Drain.Cluster c = new Drain.Cluster();
            c.id = "c" + (++seq);
            c.seq = seq;
            return c;
        });
    }

    @Test
    void similarLinesShareATemplate() {
        assertTrue(add("Connected to db-1 in 12 ms").created());
        assertFalse(add("Connected to db-2 in 7 ms").created());
        add("User 1001 logged in from 10.0.0.5");
        add("User alice logged in from 10.0.0.9");
        assertEquals(List.of("Connected to db-<num> in <num> ms", "User <*> logged in from <ip>"), templates());
    }

    @Test
    void differentLengthsAndFirstTokensNeverMerge() {
        add("Cache miss for key session");
        add("Cache miss for key session again");
        add("Lookup miss for key session");
        assertEquals(3, clusters.size());
    }

    @Test
    void thresholdSeparatesDissimilarLines() {
        add("Payment accepted for order now");
        add("Payment declined by issuer bank");
        assertEquals(2, clusters.size());
    }

    @Test
    void generalizationKeepsTheClusterAndItsId() {
        Drain.Match a = add("Shipping order to Lisbon today");
        Drain.Match b = add("Shipping order to Porto today");
        assertSame(a.cluster(), b.cluster());
        assertTrue(b.changed());
        assertEquals("Shipping order to <*> today", a.cluster().template);
        assertEquals("c1", a.cluster().id);
    }

    @Test
    void emptyBodyIsOneTemplate() {
        add("");
        add("   ");
        assertEquals(List.of("<*>"), templates());
    }

    @Test
    void maxChildrenSendsNewTokensToWildcard() {
        cfg.maxChildren = 3;
        add("alpha one two three");
        add("beta one two three");
        add("gamma one two three");
        add("delta one two three");
        // alpha, beta, then <*> holds gamma and delta (merged into one template there).
        assertEquals(3, clusters.size());
        assertEquals("<*> one two three", clusters.get(2).template);
    }

    @Test
    void rebuiltTreeGivesTheSameAnswers() {
        String[] lines = {"Retrying request 3 of 5 to inventory", "Retrying request 4 of 5 to shipping",
                          "Cache hit for key k", "Cache miss for key k", "Disk full on /var/lib/data"};
        for (String l : lines) add(l);
        List<String> before = templates();
        tree = Drain.Tree.of(clusters); // as after a restore
        for (String l : lines) assertFalse(add(l).created(), l);
        assertEquals(before.size(), templates().size());
    }

    @Test
    void longLinesAreBounded() {
        String[] toks = Drain.tokenize("w ".repeat(500));
        assertEquals(Drain.MAX_TOKENS, toks.length);
        assertEquals(Drain.WILDCARD, toks[toks.length - 1]);
    }

    private List<String> templates() {
        List<String> out = new ArrayList<>();
        for (Drain.Cluster c : clusters) out.add(c.template);
        return out;
    }
}
