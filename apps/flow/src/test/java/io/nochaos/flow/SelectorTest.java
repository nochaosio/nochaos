package io.nochaos.flow;
import org.junit.jupiter.api.Test;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;
/** Resource attributes in the filter: matched against the OTLP resource only. */
class SelectorTest {
 static JsonNode otlpSpan()throws Exception{
  var root=Server.JSON.readTree("{\"resourceSpans\":[{\"resource\":{\"attributes\":[{\"key\":\"service.name\",\"value\":{\"stringValue\":\"checkout\"}},{\"key\":\"deployment.environment.name\",\"value\":{\"stringValue\":\"prod\"}},{\"key\":\"k8s.namespace.name\",\"value\":{\"stringValue\":\"shop\"}},{\"key\":\"host.name\",\"value\":{\"stringValue\":\"web-07\"}},{\"key\":\"region\",\"value\":{\"stringValue\":\"sa-east-1\"}}]},\"scopeSpans\":[{\"spans\":[{\"traceId\":\"aa\",\"spanId\":\"bb\",\"name\":\"GET /\",\"startTimeUnixNano\":\"1700000000000000000\",\"endTimeUnixNano\":\"1700000000100000000\",\"attributes\":[{\"key\":\"region\",\"value\":{\"stringValue\":\"span-level\"}}]}]}]}]}");
  return Otlp.decode("traces",root).getFirst();
 }
 @Test void otlpKeepsTheResourceApart()throws Exception{
  var r=otlpSpan();
  assertEquals("shop",r.path("resource").path("k8s.namespace.name").asText());
  assertEquals("sa-east-1",r.path("resource").path("region").asText(),"resource value, not the span's");
  assertEquals("span-level",r.path("attributes").path("region").asText(),"attributes stay merged as before");
 }
 @Test void matchesResourcePairsExactAndWithWildcards()throws Exception{
  var r=otlpSpan();
  assertTrue(new Selector("","","k8s.namespace.name=shop","").matches(r));
  assertTrue(new Selector("prod","checkout","k8s.namespace.name=shop, host.name=web-*","").matches(r));
  assertTrue(new Selector("","","host.name=*07","").matches(r));
  assertFalse(new Selector("","","host.name=web-1*","").matches(r));
  assertFalse(new Selector("","","k8s.namespace.name=shop, host.name=db-*","").matches(r),"every pair must match");
  assertTrue(new Selector("","","region=sa-east-1","").matches(r),"the resource wins over a span attribute with the same key");
  assertFalse(new Selector("","","region=span-level","").matches(r));
  assertFalse(new Selector("","","missing.key=x","").matches(r));
  assertTrue(new Selector("","","label='a,b'","").json(Server.JSON.createObjectNode()).path("resource").asText().contains("'a,b'"));
 }
 @Test void whereReadsResourceOperand()throws Exception{
  var r=otlpSpan();
  assertTrue(Where.parse("resource.region = 'sa-east-1' AND attributes.region = 'span-level'").matches(r));
  assertTrue(Where.parse("resource.host.name LIKE 'web-%'").matches(r));
  assertTrue(Where.parse("resource.nothing IS NULL").matches(r));
 }
 @Test void uploadedEventsFallBackToAttributes(){
  assertTrue(new Selector("","","http.route=/v1/*","").matches(WhereTest.span()));
 }
 @Test void validatesAndRoundTrips(){
  for(String bad:List.of("novalue","=x","bad key=x","a='open"))assertThrows(IllegalArgumentException.class,()->new Selector("","",bad,""),bad);
  assertThrows(IllegalArgumentException.class,()->new Selector("","","",""));
  var s=new Selector("prod","checkout","k8s.namespace.name=shop","status_code >= 500");
  assertEquals("env=prod AND service.name=checkout AND resource{k8s.namespace.name=shop} AND (status_code >= 500)",s.describe());
  var back=Selector.from(s.json(Server.JSON.createObjectNode()));assertEquals(s,back);
  var parsed=Selector.parse(Server.JSON.createObjectNode().put("resource","host.name=web-*"));assertEquals("host.name=web-*",parsed.resource);
 }
}
