package io.nochaos.oop.stream.graph;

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
 * Joins the two halves of a call into one edge (port of the research
 * EdgePairingFunction). Keyed by {@link EdgeHalf#pairKey}, so Flink's shuffle
 * brings both spans of a call together without a trace-aware load balancer,
 * and the pairing survives restarts because the state is checkpointed.
 *
 * <p>Expiry is on processing time: a CLIENT whose SERVER never shows up is an
 * uninstrumented peer (a virtual node, when the span names one) or genuinely
 * unpaired, unless a CLIENT span of the same service nested inside it made the
 * real call (then it is only a wrapper and adds nothing). Every key holds bounded state: one pending edge for at most
 * {@code ttlMs}, a tombstone for {@code dedupTtlMs} that suppresses repeated
 * or late halves (at-least-once exporters retry), and for messaging at most
 * {@code maxConsumers} consumers for {@code messagingTtlMs}.
 *
 * <p>Deviation from the research job: a root SERVER is emitted right away as
 * a call from the {@link ConnectionType#USER_NODE} node. Its key contains its
 * own span id, so no client half can ever join it, and holding it until
 * expiry only cost state and delay.
 */
public class EdgePairingFunction extends KeyedProcessFunction<String, EdgeHalf, ServiceEdge> {
    public static final long DEFAULT_TTL_MS = 30_000;
    public static final long DEFAULT_DEDUP_TTL_MS = 60_000;
    public static final long DEFAULT_MESSAGING_TTL_MS = 120_000;
    public static final int DEFAULT_MAX_CONSUMERS = 1024;

    private final long ttlMs;
    private final long dedupTtlMs;
    private final long messagingTtlMs;
    private final int maxConsumers;

    private transient ValueState<PendingEdge> pending;
    private transient ValueState<Long> closedUntil;
    private transient ValueState<EdgeHalf> producer;
    private transient MapState<String, EdgeHalf> waitingConsumers;
    private transient MapState<String, Boolean> seenConsumers;
    private transient ValueState<Integer> consumerCount;
    private transient ValueState<Long> messagingExpiry;
    /** Service of a nested CLIENT span seen under this key, and until when. */
    private transient ValueState<String> wrappedBy;
    private transient ValueState<Long> wrappedUntil;

    private transient Counter completed;
    private transient Counter expired;
    private transient Counter virtualNodes;
    private transient Counter unpaired;
    private transient Counter droppedMessaging;
    private transient Counter duplicates;
    private transient Counter consumerLimit;
    private transient Counter wrappers;

    public EdgePairingFunction() {
        this(DEFAULT_TTL_MS, DEFAULT_DEDUP_TTL_MS, DEFAULT_MESSAGING_TTL_MS, DEFAULT_MAX_CONSUMERS);
    }

    public EdgePairingFunction(long ttlMs, long dedupTtlMs, long messagingTtlMs, int maxConsumers) {
        if (ttlMs <= 0 || dedupTtlMs <= 0 || messagingTtlMs <= 0 || maxConsumers <= 0) {
            throw new IllegalArgumentException("pairing horizons and consumer limit must be positive");
        }
        this.ttlMs = ttlMs;
        this.dedupTtlMs = dedupTtlMs;
        this.messagingTtlMs = messagingTtlMs;
        this.maxConsumers = maxConsumers;
    }

    @Override
    public void open(OpenContext ctx) {
        var rc = getRuntimeContext();
        pending = rc.getState(new ValueStateDescriptor<>("pending-edge", TypeInformation.of(PendingEdge.class)));
        closedUntil = rc.getState(new ValueStateDescriptor<>("closed-until", Types.LONG));
        producer = rc.getState(new ValueStateDescriptor<>("messaging-producer", TypeInformation.of(EdgeHalf.class)));
        waitingConsumers = rc.getMapState(new MapStateDescriptor<>("messaging-waiting", Types.STRING, TypeInformation.of(EdgeHalf.class)));
        seenConsumers = rc.getMapState(new MapStateDescriptor<>("messaging-seen", Types.STRING, Types.BOOLEAN));
        consumerCount = rc.getState(new ValueStateDescriptor<>("messaging-consumers", Types.INT));
        messagingExpiry = rc.getState(new ValueStateDescriptor<>("messaging-expiry", Types.LONG));
        wrappedBy = rc.getState(new ValueStateDescriptor<>("wrapped-by", Types.STRING));
        wrappedUntil = rc.getState(new ValueStateDescriptor<>("wrapped-until", Types.LONG));
        var m = rc.getMetricGroup();
        completed = m.counter("oopGraphEdgesCompleted");
        expired = m.counter("oopGraphEdgesExpired");
        virtualNodes = m.counter("oopGraphVirtualNodeEdges");
        unpaired = m.counter("oopGraphUnpairedSpans");
        droppedMessaging = m.counter("oopGraphDroppedMessagingEdges");
        // Repeated spans and counterparts arriving after a call was closed.
        duplicates = m.counter("oopGraphSuppressedHalves");
        consumerLimit = m.counter("oopGraphConsumerLimitExceeded");
        // CLIENT spans that only wrapped another client call of their service.
        wrappers = m.counter("oopGraphWrapperClientSpans");
    }

    @Override
    public void processElement(EdgeHalf half, Context ctx, Collector<ServiceEdge> out) throws Exception {
        if (half.isMessaging()) {
            processMessage(half, ctx, out);
            return;
        }
        long now = ctx.timerService().currentProcessingTime();
        if (half.nestedClient) {
            // The inner call usually ends, and is exported, before its wrapper:
            // remember it long enough for the wrapper to arrive and expire.
            long until = now + 2 * ttlMs;
            wrappedBy.update(half.service);
            wrappedUntil.update(until);
            ctx.timerService().registerProcessingTimeTimer(until);
            return;
        }
        Long closed = closedUntil.value();
        if (closed != null && closed > now) {
            duplicates.inc();
            return;
        }
        if (!half.isClient() && half.rootServer) {
            PendingEdge entry = new PendingEdge();
            entry.merge(half);
            close(ctx, now);
            completed.inc();
            out.collect(toEdge(entry, ConnectionType.USER_NODE, entry.server, ConnectionType.USER, false, true));
            return;
        }
        PendingEdge edge = pending.value();
        boolean isNew = edge == null;
        if (isNew) {
            edge = new PendingEdge();
            edge.expiryTs = now + ttlMs;
        } else if (half.isClient() ? !edge.client.isEmpty() : !edge.server.isEmpty()) {
            // A repeated copy must not overwrite the first observation.
            duplicates.inc();
            return;
        }
        edge.merge(half);
        if (edge.isComplete()) {
            if (!isNew) ctx.timerService().deleteProcessingTimeTimer(edge.expiryTs);
            pending.clear();
            close(ctx, now);
            completed.inc();
            String type = edge.connectionType.isEmpty() ? ConnectionType.RPC : edge.connectionType;
            out.collect(toEdge(edge, edge.client, edge.server, type, true, !ConnectionType.DATABASE.equals(type)));
            return;
        }
        if (isNew) ctx.timerService().registerProcessingTimeTimer(edge.expiryTs);
        pending.update(edge);
    }

    /** Tombstone: a late or repeated half of a closed call must not create another edge. */
    private void close(Context ctx, long now) throws Exception {
        long until = now + dedupTtlMs;
        closedUntil.update(until);
        ctx.timerService().registerProcessingTimeTimer(until);
    }

    @Override
    public void onTimer(long timestamp, OnTimerContext ctx, Collector<ServiceEdge> out) throws Exception {
        String wrapper = wrappedBy.value();
        Long wrappedTill = wrappedUntil.value();
        if (wrappedTill != null && wrappedTill <= timestamp) {
            wrappedBy.clear();
            wrappedUntil.clear();
        }
        Long closed = closedUntil.value();
        if (closed != null && closed <= timestamp) closedUntil.clear();
        Long messageUntil = messagingExpiry.value();
        if (messageUntil != null && messageUntil <= timestamp) {
            int unmatched = 0;
            for (String ignored : waitingConsumers.keys()) unmatched++;
            Integer count = consumerCount.value();
            if (producer.value() != null && (count == null || count == 0)) unmatched++;
            droppedMessaging.inc(unmatched);
            producer.clear();
            waitingConsumers.clear();
            seenConsumers.clear();
            consumerCount.clear();
            messagingExpiry.clear();
        }
        PendingEdge edge = pending.value();
        if (edge == null || edge.expiryTs > timestamp) return;
        pending.clear();
        if (edge.isComplete()) return;
        expired.inc();
        close(ctx, ctx.timerService().currentProcessingTime());
        if (edge.server.isEmpty() && wrapper != null && wrapper.equals(edge.client)) {
            // Its own client call inside it reached the peer; it is not one.
            wrappers.inc();
            return;
        }
        if (edge.server.isEmpty() && !edge.peer.isEmpty()) {
            virtualNodes.inc();
            out.collect(toEdge(edge, edge.client, edge.peer, ConnectionType.VIRTUAL_NODE, true, false));
            return;
        }
        unpaired.inc();
    }

    private void processMessage(EdgeHalf half, Context ctx, Collector<ServiceEdge> out) throws Exception {
        if (messagingExpiry.value() == null) {
            long expiry = ctx.timerService().currentProcessingTime() + messagingTtlMs;
            messagingExpiry.update(expiry);
            ctx.timerService().registerProcessingTimeTimer(expiry);
        }
        if (half.isClient()) {
            if (producer.value() != null) {
                duplicates.inc();
                return;
            }
            producer.update(half);
            for (EdgeHalf consumer : waitingConsumers.values()) emitDelivery(half, consumer, out);
            waitingConsumers.clear();
            return;
        }
        String id = half.spanIdentity.isEmpty() ? half.side + ":" + half.service : half.spanIdentity;
        if (seenConsumers.contains(id)) {
            duplicates.inc();
            return;
        }
        Integer previous = consumerCount.value();
        int count = previous == null ? 0 : previous;
        if (count >= maxConsumers) {
            consumerLimit.inc();
            return;
        }
        seenConsumers.put(id, true);
        consumerCount.update(count + 1);
        EdgeHalf sender = producer.value();
        if (sender == null) waitingConsumers.put(id, half);
        else emitDelivery(sender, half, out);
    }

    private void emitDelivery(EdgeHalf sender, EdgeHalf consumer, Collector<ServiceEdge> out) {
        PendingEdge d = new PendingEdge();
        d.merge(sender);
        d.merge(consumer);
        // Asynchronous delivery belongs to the consumer's event time, not to the producer's
        // older minute. Producer and consumer durations stay separate: neither is queue transit.
        d.timestampMs = consumer.timestampMs;
        completed.inc();
        out.collect(toEdge(d, d.client, d.server, ConnectionType.MESSAGING, true, true));
    }

    private static ServiceEdge toEdge(PendingEdge p, String client, String server, String type, boolean clientSide, boolean serverSide) {
        ServiceEdge e = new ServiceEdge();
        e.tenant = p.tenant;
        e.environment = p.environment;
        e.client = client;
        e.server = server;
        e.connectionType = type;
        e.failed = p.failed;
        e.clientLatencyMs = p.clientLatencyMs;
        e.serverLatencyMs = p.serverLatencyMs;
        e.hasClientLatency = clientSide && p.hasClientLatency && Double.isFinite(p.clientLatencyMs) && p.clientLatencyMs >= 0;
        e.hasServerLatency = serverSide && p.hasServerLatency && Double.isFinite(p.serverLatencyMs) && p.serverLatencyMs >= 0;
        e.timestampMs = p.timestampMs > 0 ? p.timestampMs : System.currentTimeMillis();
        return e;
    }
}
