package io.nochaos.oop.stream.logpatterns;

import io.nochaos.oop.stream.common.Keys;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

/**
 * Streaming Drain (He et al., ICWS 2017) over the masked lines of one service.
 *
 * A line is split on whitespace and routed through a fixed depth parse tree:
 * the first level is the token count, the next {@code depth - 2} levels are
 * the leading tokens (a token with a digit or a placeholder goes to the
 * {@code <*>} child; a node that already has {@code maxChildren} children
 * sends new tokens to {@code <*>} too). The leaf holds candidate templates;
 * the most similar one wins:
 *
 *   similarity = tokens equal to the template / token count, template wildcards not counted
 *
 * At or above the threshold the line joins that template and every position
 * where it differs becomes {@code <*>}; otherwise it starts a new template.
 *
 * The tree is not kept in Flink state: each template records the route it was
 * inserted with, and the tree is the union of those routes, rebuilt after a
 * restore or an eviction. Templates are plain POJOs in a list, so state stays
 * small and the result never depends on map iteration order.
 */
public final class Drain {
    public static final String WILDCARD = "<*>";
    /** Lines longer than this many tokens keep their head; the rest becomes one wildcard. */
    public static final int MAX_TOKENS = 120;

    /** Tuning; defaults follow drain3 (depth 4, similarity 0.4-0.5, 100 children). */
    public static final class Config implements java.io.Serializable {
        public int depth = 4;
        public double similarity = 0.5;
        public int maxChildren = 100;
    }

    /** One template. Public fields and a no-arg constructor make it a Flink POJO. */
    public static class Cluster {
        /** Stable id: Keys.id(tenant, environment, service, template at creation). */
        public String id = "";
        /** Creation order inside the service. */
        public long seq;
        /** Current template (generalizes over time; the id does not change). */
        public String template = "";
        /** Route through the tree, encoded with Keys.of. */
        public String route = "";
        public transient String[] tokens;

        public Cluster() {}

        String[] tokens() {
            if (tokens == null) tokens = template.split(" ", -1);
            return tokens;
        }
    }

    /** Result of adding a line. */
    public record Match(Cluster cluster, boolean created, boolean changed) {}

    /** Parse tree index over a list of clusters; rebuilt from their routes. */
    public static final class Tree {
        private final Map<String, LinkedHashSet<String>> children = new HashMap<>();
        private final Map<String, List<Cluster>> leaves = new HashMap<>();

        public static Tree of(List<? extends Cluster> clusters) {
            Tree t = new Tree();
            List<Cluster> sorted = new ArrayList<>(clusters);
            sorted.sort((a, b) -> Long.compare(a.seq, b.seq));
            for (Cluster c : sorted) t.insert(c);
            return t;
        }

        void insert(Cluster c) {
            List<String> route = Keys.split(c.route);
            String node = "";
            for (String step : route) {
                children.computeIfAbsent(node, k -> new LinkedHashSet<>()).add(step);
                node = Keys.of(node, step);
            }
            leaves.computeIfAbsent(node, k -> new ArrayList<>()).add(c);
        }

        int leafCount() { return leaves.size(); }
    }

    private Drain() {}

    /** Splits a masked line into tokens (an empty line is one wildcard). */
    public static String[] tokenize(String text) {
        String t = text == null ? "" : text.strip();
        if (t.isEmpty()) return new String[] {WILDCARD};
        String[] toks = t.split("\\s+");
        if (toks.length > MAX_TOKENS) {
            toks = Arrays.copyOf(toks, MAX_TOKENS);
            toks[MAX_TOKENS - 1] = WILDCARD;
        }
        return toks;
    }

    /** A token routed as {@code <*>}: it has a digit or is (or contains) a placeholder. */
    static boolean variable(String tok) {
        if (tok.indexOf('<') >= 0 && tok.indexOf('>') > tok.indexOf('<')) return true;
        for (int i = 0; i < tok.length(); i++) if (Character.isDigit(tok.charAt(i))) return true;
        return false;
    }

    /** The leaf a line would land in, or null when the tree has no path for it. */
    static List<Cluster> search(Tree tree, String[] toks, Config cfg) {
        String len = Integer.toString(toks.length);
        LinkedHashSet<String> lengths = tree.children.get("");
        if (lengths == null || !lengths.contains(len)) return null;
        String node = Keys.of("", len);
        int levels = Math.min(cfg.depth - 2, toks.length);
        for (int i = 0; i < levels; i++) {
            LinkedHashSet<String> kids = tree.children.get(node);
            if (kids == null) return null;
            String tok = variable(toks[i]) ? WILDCARD : toks[i];
            if (kids.contains(tok)) {
                node = Keys.of(node, tok);
            } else if (kids.contains(WILDCARD)) {
                node = Keys.of(node, WILDCARD);
            } else {
                return null;
            }
        }
        return tree.leaves.get(node);
    }

    /** The route a new template takes (drain3 add_seq_to_prefix_tree). */
    static List<String> insertRoute(Tree tree, String[] toks, Config cfg) {
        List<String> route = new ArrayList<>();
        String len = Integer.toString(toks.length);
        route.add(len);
        String node = Keys.of("", len);
        int levels = Math.min(cfg.depth - 2, toks.length);
        for (int i = 0; i < levels; i++) {
            LinkedHashSet<String> kids = tree.children.getOrDefault(node, new LinkedHashSet<>());
            String tok = toks[i];
            String step;
            if (kids.contains(tok) && !variable(tok)) {
                step = tok;
            } else if (variable(tok)) {
                step = WILDCARD;
            } else if (kids.contains(WILDCARD)) {
                step = kids.size() < cfg.maxChildren ? tok : WILDCARD;
            } else if (kids.size() + 1 < cfg.maxChildren) {
                step = tok;
            } else {
                step = WILDCARD;
            }
            route.add(step);
            node = Keys.of(node, step);
        }
        return route;
    }

    static double similarity(String[] template, String[] line) {
        int equal = 0;
        int wildcards = 0;
        for (int i = 0; i < template.length; i++) {
            if (WILDCARD.equals(template[i])) {
                wildcards++;
            } else if (template[i].equals(line[i])) {
                equal++;
            }
        }
        // A template of wildcards only has nothing to compare: the leaf already
        // matched its length and leading tokens.
        if (wildcards == template.length) return 1.0;
        return (double) equal / template.length;
    }

    /**
     * Adds one masked line to the clusters of a service.
     *
     * @param factory creates a new cluster (with its id and seq) for a template
     *                text; it may instead return the existing cluster that already
     *                has that id (a template that generalized away from its
     *                creation text and was matched again), which then absorbs the line
     */
    public static <C extends Cluster> Match add(List<C> clusters, Tree tree, String text, Config cfg,
                                                java.util.function.Function<String, C> factory) {
        String[] toks = tokenize(text);
        List<Cluster> leaf = search(tree, toks, cfg);
        Cluster best = null;
        double bestSim = -1;
        if (leaf != null) {
            for (Cluster c : leaf) {
                if (c.tokens().length != toks.length) continue;
                double sim = similarity(c.tokens(), toks);
                // Ties go to the older template, so the result does not depend on list order.
                if (sim > bestSim || (sim == bestSim && best != null && c.seq < best.seq)) {
                    best = c;
                    bestSim = sim;
                }
            }
        }
        if (best != null && bestSim >= cfg.similarity) {
            return new Match(best, false, merge(best, toks));
        }
        String template = String.join(" ", toks);
        C c = factory.apply(template);
        if (clusters.contains(c)) {
            return new Match(c, false, merge(c, toks));
        }
        c.template = template;
        c.tokens = toks;
        c.route = Keys.of(insertRoute(tree, toks, cfg).toArray(new String[0]));
        clusters.add(c);
        tree.insert(c);
        return new Match(c, true, false);
    }

    /** Generalizes the template where the line differs. */
    static boolean merge(Cluster c, String[] line) {
        String[] t = c.tokens();
        boolean changed = false;
        for (int i = 0; i < t.length; i++) {
            if (!WILDCARD.equals(t[i]) && !t[i].equals(line[i])) {
                t[i] = WILDCARD;
                changed = true;
            }
        }
        if (changed) c.template = String.join(" ", t);
        return changed;
    }
}
