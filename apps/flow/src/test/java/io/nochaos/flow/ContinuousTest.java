package io.nochaos.flow;
import org.junit.jupiter.api.Test;
import org.apache.flink.types.Row;
import org.apache.flink.util.Collector;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
class ContinuousTest {
 static final int OFFSET=Engine.BASE,VERSION=Engine.BASE+1,PARTITION=Engine.BASE+2;
 @Test void orderedRuleBarrierHasExactProspectiveSemantics()throws Exception {
  var filter=new Continuous.Filter("session","prod","checkout-api");var rows=new ArrayList<Row>();
  Collector<Row> out=new Collector<>(){public void collect(Row r){rows.add(r);}public void close(){}};
  filter.flatMap(event(10,"checkout-api"),out);
  filter.flatMap("{\"kind\":\"rule\",\"offset\":11,\"session\":\"other\",\"env\":\"prod\",\"service\":\"payments\",\"version\":9}",out);
  filter.flatMap(event(12,"payments"),out);
  filter.flatMap("{\"kind\":\"rule\",\"offset\":13,\"session\":\"session\",\"env\":\"prod\",\"service\":\"payments\",\"version\":2}",out);
  filter.flatMap(event(14,"checkout-api"),out);filter.flatMap(event(15,"payments"),out);
  assertEquals(2,rows.size());assertEquals("checkout-api",rows.get(0).getField(2));assertEquals(1L,rows.get(0).getField(VERSION));assertEquals(10L,rows.get(0).getField(OFFSET));assertEquals("payments",rows.get(1).getField(2));assertEquals(2L,rows.get(1).getField(VERSION));assertEquals(15L,rows.get(1).getField(OFFSET));
  assertEquals(Engine.BASE+3,rows.get(0).getArity());
 }
 @Test void ruleInOnePartitionDoesNotChangeAnotherPartition()throws Exception {
  var filter=new Continuous.Filter("session","prod","checkout-api");var rows=new ArrayList<Row>();
  Collector<Row> out=new Collector<>(){public void collect(Row r){rows.add(r);}public void close(){}};
  filter.flatMap("{\"kind\":\"rule\",\"partition\":0,\"offset\":13,\"session\":\"session\",\"env\":\"prod\",\"service\":\"payments\",\"version\":2}",out);
  var other=(com.fasterxml.jackson.databind.node.ObjectNode)Server.JSON.readTree(event(14,"checkout-api"));other.put("partition",1);filter.flatMap(other.toString(),out);
  filter.flatMap(event(14,"checkout-api"),out);filter.flatMap(event(15,"payments"),out);
  assertEquals(2,rows.size());assertEquals(1L,rows.get(0).getField(VERSION));assertEquals(1,rows.get(0).getField(PARTITION));assertEquals(2L,rows.get(1).getField(VERSION));assertEquals(0,rows.get(1).getField(PARTITION));
 }
 @Test void conditionTravelsInsideTheBarrierAndPromotesCorrelationColumns()throws Exception {
  var filter=new Continuous.Filter("session",new Selector("prod","","status_code >= 500"),0);var rows=new ArrayList<Row>();
  Collector<Row> out=new Collector<>(){public void collect(Row r){rows.add(r);}public void close(){}};
  filter.flatMap(event(1,"checkout-api",200),out);filter.flatMap(event(2,"checkout-api",503),out);
  filter.flatMap("{\"kind\":\"rule\",\"offset\":3,\"session\":\"session\",\"env\":\"\",\"service\":\"\",\"where\":\"attributes.http.route LIKE '/v1/%' AND trace_id IS NOT NULL\",\"version\":2}",out);
  filter.flatMap(event(4,"payments",200),out);filter.flatMap(event(5,"payments",503),out);
  assertEquals(List.of("e2","e4","e5"),rows.stream().map(r->r.getField(0)).toList());
  assertEquals(List.of(1L,2L,2L),rows.stream().map(r->r.getField(VERSION)).toList());
  assertEquals("t2",rows.get(0).getField(10));assertEquals("ERROR",rows.get(0).getField(13));assertEquals("OK",rows.get(1).getField(13));
 }
 static String event(int offset,String service){return event(offset,service,200);}
 static String event(int offset,String service,int status){return "{\"kind\":\"event\",\"offset\":"+offset+",\"row\":{\"event_id\":\"e"+offset+"\",\"service\":\""+service+"\",\"environment\":\"prod\",\"event_time\":\"2026-11-05T12:00:00Z\",\"status_code\":"+status+",\"trace_id\":\"t"+offset+"\",\"span_status\":\""+(status>=500?"ERROR":"OK")+"\",\"attributes\":{\"http.route\":\"/v1/orders\"}}}";}
}
