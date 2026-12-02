package io.nochaos.oop.stream.graph;

import static io.nochaos.oop.stream.graph.GraphFixtures.span;
import static org.junit.jupiter.api.Assertions.*;

import io.nochaos.oop.stream.common.SpanRecord;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.streaming.api.operators.KeyedProcessOperator;
import org.apache.flink.streaming.runtime.streamrecord.StreamRecord;
import org.apache.flink.streaming.util.KeyedOneInputStreamOperatorTestHarness;
import org.junit.jupiter.api.Test;

/** One trace through halves, pairing and the minute aggregation: the shape the API reads. */
class ServiceGraphFlowTest {
    @Test
    void aTraceBecomesTheExpectedEdges() throws Exception {
        List<SpanRecord> trace = new ArrayList<>();
        trace.add(span("frontend", SpanRecord.KIND_SERVER, "0000000000000001", ""));
        trace.add(span("frontend", SpanRecord.KIND_CLIENT, "0000000000000002", "0000000000000001"));
        trace.add(span("checkout", SpanRecord.KIND_SERVER, "0000000000000003", "0000000000000002"));
        SpanRecord db = span("checkout", SpanRecord.KIND_CLIENT, "0000000000000004", "0000000000000003");
        db.dbSystem = "postgresql";
        trace.add(db);
        SpanRecord ext = span("checkout", SpanRecord.KIND_CLIENT, "0000000000000005", "0000000000000003");
        ext.serverAddress = "api.payments.example";
        trace.add(ext);
        trace.add(span("checkout", SpanRecord.KIND_PRODUCER, "0000000000000006", "0000000000000003"));
        SpanRecord consumer = span("fraud", SpanRecord.KIND_CONSUMER, "0000000000000007", "");
        consumer.links.add(GraphFixtures.TRACE + ":0000000000000006");
        trace.add(consumer);
        // Same call ids in another tenant must not pair with the first one.
        trace.add(span("other", "production", "intruder", SpanRecord.KIND_SERVER, "0000000000000009", "0000000000000002"));

        var pairing = new KeyedOneInputStreamOperatorTestHarness<>(
                new KeyedProcessOperator<>(new EdgePairingFunction()), (EdgeHalf x) -> x.pairKey, Types.STRING);
        pairing.open();
        pairing.setProcessingTime(0);
        for (SpanRecord s : trace) {
            List<EdgeHalf> hs = new ArrayList<>();
            Halves.from(s, hs::add);
            for (EdgeHalf x : hs) pairing.processElement(new StreamRecord<>(x));
        }
        pairing.setProcessingTime(EdgePairingFunction.DEFAULT_TTL_MS + 1);
        List<ServiceEdge> edges = pairing.extractOutputValues();
        pairing.close();

        Map<String, String> byEdge = edges.stream().collect(Collectors.toMap(
                e -> e.tenant + "|" + e.client + ">" + e.server, e -> e.connectionType));
        assertEquals(Map.of(
                "tenant1|user>frontend", ConnectionType.USER,
                "tenant1|frontend>checkout", ConnectionType.RPC,
                "tenant1|checkout>postgresql", ConnectionType.DATABASE,
                "tenant1|checkout>api.payments.example", ConnectionType.VIRTUAL_NODE,
                "tenant1|checkout>fraud", ConnectionType.MESSAGING), byEdge);

        long t = 1_800_000_000_000L;
        var minutes = new KeyedOneInputStreamOperatorTestHarness<>(
                new KeyedProcessOperator<>(new EdgeMinuteFunction()), ServiceEdge::callerKey, Types.STRING);
        minutes.open();
        minutes.setProcessingTime(t);
        for (ServiceEdge e : edges) minutes.processElement(new StreamRecord<>(e));
        minutes.setProcessingTime(t + EdgeMinuteFunction.FLUSH_MS);
        List<EdgeBucket> rows = minutes.extractOutputValues();
        minutes.close();
        assertEquals(5, rows.size());
        assertTrue(rows.stream().allMatch(b -> b.minute == t && b.calls == 1));
    }
}
