package io.nochaos.flow;
import org.junit.jupiter.api.Test;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;
class WhereTest {
 static JsonNode span(){try{return Server.JSON.readTree("{\"event_id\":\"e1\",\"service\":\"checkout-api\",\"environment\":\"prod\",\"signal\":\"span\",\"metric\":\"POST /v1/orders\",\"duration_ms\":748.0,\"status_code\":503,\"value\":1,\"span_status\":\"ERROR\",\"trace_id\":\"abc\",\"attributes\":{\"http.route\":\"/v1/orders\",\"http.request.method\":\"POST\",\"retry\":true,\"attempt\":2}}");}catch(Exception e){throw new RuntimeException(e);}}
 static JsonNode log(){try{return Server.JSON.readTree("{\"event_id\":\"e2\",\"service\":\"payments\",\"environment\":\"prod\",\"signal\":\"log\",\"metric\":\"log\",\"severity\":\"ERROR\",\"body\":\"timeout talking to bank\",\"attributes\":{\"http.route\":\"/v1/pay\"}}");}catch(Exception e){throw new RuntimeException(e);}}
 static boolean test(String where,JsonNode row){return Where.parse(where).matches(row);}
 @Test void comparesNumbersTextAndAttributes(){
  assertTrue(test("status_code >= 500",span()));assertFalse(test("status_code >= 500",log()));
  assertTrue(test("duration_ms > 700 AND service = 'checkout-api'",span()));
  assertTrue(test("attributes.http.route = '/v1/orders'",span()));assertTrue(test("attr.http.request.method = 'POST'",span()));assertTrue(test("$.attempt >= 2",span()));assertTrue(test("attributes.retry = true",span()));
  assertTrue(test("signal IN ('log','metric') OR span_status = 'ERROR'",span()));assertTrue(test("signal IN ('log','metric')",log()));
  assertTrue(test("duration_ms BETWEEN 700 AND 800",span()));assertFalse(test("duration_ms NOT BETWEEN 700 AND 800",span()));
  assertTrue(test("body LIKE '%timeout%'",log()));assertTrue(test("body ILIKE '%TIMEOUT%'",log()));assertFalse(test("body LIKE '%TIMEOUT%'",log()));assertTrue(test("metric REGEXP '^POST /v1/'",span()));
  assertTrue(test("NOT (severity = 'INFO') AND severity IS NOT NULL",log()));assertTrue(test("duration_ms IS NULL",log()));assertFalse(test("duration_ms > 0",log()),"NULL comparisons are false");
  assertTrue(test("(status_code >= 500 OR severity = 'ERROR') AND environment = 'prod'",log()));
  assertTrue(test("status_code <> 200",span()));assertTrue(test("status_code != 200",span()));assertTrue(test("trace_id = 'abc'",span()));
 }
 @Test void rejectsUnknownColumnsAndBrokenSyntax(){
  for(String bad:List.of("foo = 1","status_code >","status_code = 'x","service LIKE 5","service IN ()","status_code >= 500 AND","(status_code = 1","service = 'a' 'b'","DROP = 1","x".repeat(2001),"service REGEXP '('","AND = 1")){
   assertThrows(IllegalArgumentException.class,()->Where.parse(bad),bad);
  }
  assertNull(Where.parse("  "));assertTrue(Where.valid("status_code = 200"));assertFalse(Where.valid("status_code ="));
  var error=assertThrows(IllegalArgumentException.class,()->Where.parse("servico = 'a'"));assertTrue(error.getMessage().contains("position"),error.getMessage());
 }
 @Test void selectorCombinesEnvServiceAndCondition(){
  var s=new Selector("prod","","status_code >= 500");assertTrue(s.matches(span()));assertFalse(s.matches(log()));
  assertEquals("env=prod AND (status_code >= 500)",s.describe());
  assertThrows(IllegalArgumentException.class,()->new Selector("","",""));assertThrows(IllegalArgumentException.class,()->new Selector("","","status_code >"));
  var roundTrip=Selector.from(s.json(Server.JSON.createObjectNode()));assertEquals(s,roundTrip);assertTrue(roundTrip.matches(span()));
  var parsed=Selector.parse(Server.JSON.createObjectNode().put("service.name","payments").put("where","severity = 'ERROR'"));assertTrue(parsed.matches(log()));assertFalse(parsed.matches(span()));
 }
 @Test void survivesJavaSerialization()throws Exception {
  var out=new java.io.ByteArrayOutputStream();try(var o=new java.io.ObjectOutputStream(out)){o.writeObject(new Selector("","","attributes.http.route LIKE '/v1/%' AND status_code >= 500"));}
  Selector back;try(var in=new java.io.ObjectInputStream(new java.io.ByteArrayInputStream(out.toByteArray()))){back=(Selector)in.readObject();}
  assertTrue(back.matches(span()));assertFalse(back.matches(log()));
 }
}
