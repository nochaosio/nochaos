package io.nochaos.flow;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;

class EngineTest {
    static final String INPUT="""
      [{"event_id":"a","service":"checkout","duration_ms":100,"status_code":200,"attributes":{"method":"GET"}},
       {"event_id":"b","service":"checkout","duration_ms":600,"status_code":503,"attributes":{"method":"POST"}},
       {"event_id":"c","service":"payments","duration_ms":300,"status_code":200,"attributes":{"method":"GET"}}]
      """;
    Map<String,Object> execute(String sql) throws Exception {
        var request=Server.JSON.createObjectNode();request.put("sql",sql);request.set("rows",Server.JSON.readTree(INPUT));
        return new Engine().run(request,new AtomicReference<>());
    }
    @SuppressWarnings("unchecked")
    @Test void flinkEnrichesAndFiltersActualRows() throws Exception {
        var result=execute("SELECT event_id, duration_ms / 1000 AS duration_s, JSON_VALUE(attributes, '$.method') AS http_method FROM telemetry WHERE status_code >= 500");
        assertEquals(3,result.get("input_count"));assertEquals(1,result.get("output_count"));assertNotNull(result.get("job_id"));
        var rows=(List<Map<String,Object>>)result.get("rows");assertEquals("b",rows.getFirst().get("event_id"));assertEquals(0.6,((Number)rows.getFirst().get("duration_s")).doubleValue(),0.00001);assertEquals("POST",rows.getFirst().get("http_method"));
        assertTrue(result.get("plan").toString().contains("Execution Plan"));
    }
    @SuppressWarnings("unchecked")
    @Test void flinkAggregatesAndReturnsEmptyResult() throws Exception {
        var result=execute("SELECT service, COUNT(*) AS requests, AVG(duration_ms) AS avg_ms FROM telemetry GROUP BY service");
        var rows=(List<Map<String,Object>>)result.get("rows");
        assertEquals(2,rows.size());var checkout=rows.stream().filter(r->r.get("service").equals("checkout")).findFirst().orElseThrow();
        assertEquals(2L,((Number)checkout.get("requests")).longValue());assertEquals(350.0,((Number)checkout.get("avg_ms")).doubleValue());
        assertEquals(0,execute("SELECT * FROM telemetry WHERE status_code > 900").get("output_count"));
    }
    @SuppressWarnings("unchecked")
    @Test void approximatePercentilesAreAvailableInBatch() throws Exception {
        var result=execute("SELECT service, P95(duration_ms) AS p95, PERCENTILE(duration_ms, 0.5) AS p50, P99(duration_ms) AS p99 FROM telemetry GROUP BY service");
        var rows=(List<Map<String,Object>>)result.get("rows");assertEquals(2,rows.size());
        var checkout=rows.stream().filter(r->r.get("service").equals("checkout")).findFirst().orElseThrow();
        double p95=((Number)checkout.get("p95")).doubleValue();assertTrue(p95>=100&&p95<=600,"p95="+p95);
        var payments=rows.stream().filter(r->r.get("service").equals("payments")).findFirst().orElseThrow();assertEquals(300.0,((Number)payments.get("p50")).doubleValue(),0.0001);
    }
    @SuppressWarnings("unchecked")
    @Test void correlationColumnsAreFirstClass() throws Exception {
        var request=Server.JSON.createObjectNode();request.put("sql","SELECT trace_id, span_status, severity, body FROM telemetry WHERE trace_id = 'abc'");
        request.set("rows",Server.JSON.readTree("[{\"event_id\":\"a\",\"trace_id\":\"abc\",\"span_status\":\"ERROR\"},{\"event_id\":\"b\",\"trace_id\":\"abc\",\"signal\":\"log\",\"severity\":\"ERROR\",\"body\":\"boom\"},{\"event_id\":\"c\",\"trace_id\":\"zzz\"}]"));
        var rows=(List<Map<String,Object>>)new Engine().run(request,new AtomicReference<>()).get("rows");assertEquals(2,rows.size());assertEquals("boom",rows.stream().filter(r->"ERROR".equals(r.get("severity"))).findFirst().orElseThrow().get("body"));
    }
    @Test void rejectsDDLAndMalformedQueries() {
        assertThrows(org.apache.flink.table.api.ValidationException.class,()->execute("DROP TABLE telemetry"));
        assertThrows(org.apache.flink.table.api.ValidationException.class,()->execute("SELECT non_existing FROM telemetry"));
        assertThrows(Exception.class,()->execute("SELECT * FROM telemetry; DROP TABLE telemetry"));
    }
    @Test void validatesRowsBeforeExecution() throws Exception {
        for(String input:List.of("[]","{}","[null]","[{\"duration_ms\":\"slow\"}]","[{\"status_code\":200.5}]","[{\"event_time\":\"bad\"}]","[{\"attributes\":[]}]")){
            var node=Server.JSON.readTree(input);assertThrows(IllegalArgumentException.class,()->Engine.inputRows(node),input);
        }
        var tooMany=Server.JSON.createArrayNode();for(int i=0;i<65;i++)tooMany.addObject();assertThrows(IllegalArgumentException.class,()->Engine.inputRows(tooMany));
        assertThrows(IllegalArgumentException.class,()->Engine.validateSQL(" "));
        assertThrows(IllegalArgumentException.class,()->Engine.validateSQL("x".repeat(8001)));
        var rows=Engine.inputRows(Server.JSON.readTree("[{}]"));assertEquals("unknown",rows.getFirst().getField(2));assertNull(rows.getFirst().getField(6));
    }
}
