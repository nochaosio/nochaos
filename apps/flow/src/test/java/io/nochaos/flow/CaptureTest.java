package io.nochaos.flow;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import java.util.concurrent.atomic.AtomicReference;
class CaptureTest {
 @Test void filtersAndCapsInsideFlink() throws Exception {
  var capture=new Capture();var input=Server.JSON.createObjectNode().put("env","prod");
  var result=capture.capture(input,new Engine(),new AtomicReference<>());
  assertEquals(400L,result.get("matched"));assertEquals(64,result.get("captured"));assertEquals(336L,result.get("omitted"));assertEquals(true,result.get("partial"));
  var rows=capture.rows(result.get("capture_id").toString());assertEquals(64,rows.size());for(var row:rows)assertEquals("prod",row.get("environment").asText());
  var query=Server.JSON.createObjectNode().put("sql","SELECT COUNT(*) AS n FROM telemetry");query.set("rows",rows);
  assertEquals(1,new Engine().run(query,new AtomicReference<>()).get("output_count"));
 }
 @Test void conditionSelectsInsideTheSyntheticBatch() throws Exception {
  var capture=new Capture();var input=Server.JSON.createObjectNode().put("where","status_code >= 500 AND attributes.method = 'GET'");
  var result=capture.capture(input,new Engine(),new AtomicReference<>());
  assertEquals(36L,result.get("matched"));assertEquals(36,result.get("captured"));assertEquals("(status_code >= 500 AND attributes.method = 'GET')",result.get("filter"));
  for(var row:capture.rows(result.get("capture_id").toString())){assertEquals(503,row.get("status_code").asInt());assertEquals("ERROR",row.get("span_status").asText());}
  var none=capture.capture(Server.JSON.createObjectNode().put("where","status_code > 900"),new Engine(),new AtomicReference<>());assertEquals(0L,none.get("matched"));assertEquals(0,none.get("captured"));
  assertThrows(IllegalArgumentException.class,()->capture.capture(Server.JSON.createObjectNode().put("where","status_code >"),new Engine(),new AtomicReference<>()));
 }
 @Test void requiresFilterAndValidCapture(){
  var capture=new Capture();assertThrows(IllegalArgumentException.class,()->capture.capture(Server.JSON.createObjectNode(),new Engine(),new AtomicReference<>()));assertThrows(IllegalArgumentException.class,()->capture.rows("unknown"));
 }
}
