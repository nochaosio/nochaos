package io.nochaos.oop.stream.graph;

import io.nochaos.oop.stream.common.Keys;
import io.nochaos.oop.stream.common.SpanRecord;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.function.Consumer;

/**
 * Turns a span into the halves of the calls it takes part in (port of the
 * research TraceToEdgeHalves on top of {@link SpanRecord}, whose semantic
 * conventions are already resolved).
 *
 * <p>The pair key is the identity of the call, not of a span: a CLIENT or
 * PRODUCER span is keyed by its own span id and the SERVER or CONSUMER span
 * that answers it by its parent span id. A CONSUMER with span links pairs
 * with every producer it links to (links take precedence over a local
 * receive/process parent; a consumer may even start another trace). Root
 * SERVER spans get a key of their own (two entry points of one trace must not
 * collide). INTERNAL spans are not part of any edge. Every key starts with
 * tenant and environment. A non-database CLIENT span with a parent also sends
 * a {@link EdgeHalf#nestedClient} marker to its parent's key, so a CLIENT span
 * that only wraps another one is not mistaken for a call to an unknown peer.
 */
public final class Halves {
    private Halves() {}

    /** Bounded fan-in: a consumer pairs with at most this many linked producers. */
    static final int MAX_LINKS = 16;

    public static int from(SpanRecord s, Consumer<EdgeHalf> out) {
        switch (s.kind) {
            case SpanRecord.KIND_CLIENT, SpanRecord.KIND_PRODUCER -> {
                EdgeHalf h = base(s, EdgeHalf.CLIENT);
                h.pairKey = Keys.of(s.tenant, s.environment, s.traceId, s.spanId);
                if (s.kind == SpanRecord.KIND_PRODUCER) {
                    h.connectionType = ConnectionType.MESSAGING;
                } else {
                    h.dbName = databaseName(s);
                    h.peer = !s.peerService.isEmpty() ? s.peerService : s.serverAddress;
                }
                out.accept(h);
                if (s.kind != SpanRecord.KIND_CLIENT || !h.dbName.isEmpty() || s.isRoot()) return 1;
                // Tell the parent it has a client call inside it: a parent CLIENT
                // span that is only a wrapper must not become a virtual node.
                EdgeHalf marker = base(s, EdgeHalf.CLIENT);
                marker.nestedClient = true;
                marker.pairKey = Keys.of(s.tenant, s.environment, s.traceId, s.parentSpanId);
                out.accept(marker);
                return 2;
            }
            case SpanRecord.KIND_SERVER -> {
                EdgeHalf h = base(s, EdgeHalf.SERVER);
                if (s.isRoot()) {
                    h.rootServer = true;
                    h.pairKey = Keys.of(s.tenant, s.environment, s.traceId, "root", s.spanId);
                } else {
                    h.pairKey = Keys.of(s.tenant, s.environment, s.traceId, s.parentSpanId);
                }
                out.accept(h);
                return 1;
            }
            case SpanRecord.KIND_CONSUMER -> {
                if (!s.links.isEmpty()) {
                    Set<String> seen = new LinkedHashSet<>();
                    for (String link : s.links) {
                        int colon = link.indexOf(':');
                        if (colon <= 0 || colon == link.length() - 1) continue;
                        if (seen.size() >= MAX_LINKS || !seen.add(link)) continue;
                        EdgeHalf h = base(s, EdgeHalf.SERVER);
                        h.connectionType = ConnectionType.MESSAGING;
                        h.pairKey = Keys.of(s.tenant, s.environment, link.substring(0, colon), link.substring(colon + 1));
                        out.accept(h);
                    }
                    if (!seen.isEmpty()) return seen.size();
                }
                // A root consumer without links names no producer: nothing to pair with.
                if (s.isRoot()) return 0;
                EdgeHalf h = base(s, EdgeHalf.SERVER);
                h.connectionType = ConnectionType.MESSAGING;
                h.pairKey = Keys.of(s.tenant, s.environment, s.traceId, s.parentSpanId);
                out.accept(h);
                return 1;
            }
            default -> {
                return 0;
            }
        }
    }

    private static EdgeHalf base(SpanRecord s, String side) {
        EdgeHalf h = new EdgeHalf();
        h.tenant = s.tenant;
        h.environment = s.environment;
        h.side = side;
        h.service = s.service;
        h.latencyMs = s.durationMs();
        h.failed = s.error;
        h.timestampMs = s.startMs();
        h.spanIdentity = s.traceId + ":" + s.spanId;
        return h;
    }

    /**
     * The database node a client span talks to: "system:namespace" (so a
     * PostgreSQL "shop" and a MongoDB "shop" stay two nodes), the system when
     * the namespace is empty or purely numeric (the Redis database index), and
     * the namespace alone when no system is known; "" when the span is not a
     * database call.
     */
    static String databaseName(SpanRecord s) {
        if (s.dbSystem.isEmpty() && s.dbNamespace.isEmpty()) return "";
        boolean named = !s.dbNamespace.isEmpty() && !s.dbNamespace.chars().allMatch(Character::isDigit);
        if (s.dbSystem.isEmpty()) return s.dbNamespace;
        return named ? s.dbSystem + ":" + s.dbNamespace : s.dbSystem;
    }
}
