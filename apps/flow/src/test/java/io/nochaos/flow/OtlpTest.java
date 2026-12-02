package io.nochaos.flow;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import java.util.List;
class OtlpTest {
 @Test void decodesResourceAndSpan()throws Exception{
  var root=Server.JSON.readTree("""
  {"resourceSpans":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":"checkout"}},{"key":"service.instance.id","value":{"stringValue":"fake-1"}},{"key":"deployment.environment.name","value":{"stringValue":"prod"}}]},"scopeSpans":[{"spans":[{"traceId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","spanId":"bbbbbbbbbbbbbbbb","name":"request","startTimeUnixNano":"1000000000","endTimeUnixNano":"1600000000"}]}]}]}
  """);
  var rows=Otlp.decode("traces",root);assertEquals(1,rows.size());var r=rows.getFirst();assertEquals("checkout",r.path("service").asText());assertEquals("prod",r.path("environment").asText());assertEquals(600,r.path("duration_ms").asDouble());assertEquals("fake-1",r.path("attributes").path("service.instance.id").asText());
  assertEquals("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",r.path("trace_id").asText());assertEquals("bbbbbbbbbbbbbbbb",r.path("span_id").asText());assertFalse(r.path("attributes").has("trace_id"));assertTrue(r.has("span_status"));
 }
 @Test void logsPromoteSeverityAndBody()throws Exception{
  var root=Server.JSON.readTree("{\"resourceLogs\":[{\"resource\":{\"attributes\":[{\"key\":\"service.name\",\"value\":{\"stringValue\":\"pay\"}}]},\"scopeLogs\":[{\"logRecords\":[{\"timeUnixNano\":\"1000000000\",\"severityNumber\":17,\"body\":{\"stringValue\":\"request failed\"},\"traceId\":\"cc\"},{\"timeUnixNano\":\"1000000000\",\"severityText\":\"WARN\",\"body\":{\"stringValue\":\"slow\"}}]}]}]}");
  var rows=Otlp.decode("logs",root);assertEquals("ERROR",rows.get(0).path("severity").asText());assertEquals("request failed",rows.get(0).path("body").asText());assertEquals("cc",rows.get(0).path("trace_id").asText());assertEquals("WARN",rows.get(1).path("severity").asText());assertFalse(rows.get(1).has("trace_id"));
  var inbox=new Otlp();inbox.ingest(rows);assertTrue(((java.util.Map<?,?>)inbox.status().get("attribute_keys")).containsKey("log"));
 }
 @Test void bufferAndResourceInventoryStayBounded(){
  var inbox=new Otlp();for(int i=0;i<4200;i++){var row=Server.JSON.createObjectNode().put("service","s").put("signal","span").put("environment","prod");row.putObject("attributes").put("service.instance.id","instance-"+i);inbox.ingest(List.of(row));}
  var result=inbox.status();assertEquals(4096,result.get("buffered"));assertEquals(104L,result.get("buffer_evictions"));assertEquals(100,((List<?>)result.get("resources")).size());
 }
 @Test void rejectsWrongEnvelope(){assertThrows(IllegalArgumentException.class,()->Otlp.decode("traces",Server.JSON.createObjectNode()));}
}
