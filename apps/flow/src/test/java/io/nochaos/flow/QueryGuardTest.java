package io.nochaos.flow;
import org.junit.jupiter.api.Test;
import org.apache.flink.table.api.*;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
class QueryGuardTest {
 static TableEnvironment table(){var t=TableEnvironment.create(EnvironmentSettings.newInstance().inStreamingMode().build());t.executeSql("CREATE TEMPORARY TABLE telemetry (event_id STRING, service STRING, environment STRING, duration_ms DOUBLE, event_time TIMESTAMP(3), event_ts AS event_time, WATERMARK FOR event_ts AS event_ts - INTERVAL '5' SECOND) WITH ('connector'='datagen')");Percentile.register(t);return t;}
 @Test void boundedAggregatesAndProjections()throws Exception{
  var t=table();for(String sql:List.of("SELECT * FROM telemetry","SELECT service, COUNT(*) AS n FROM telemetry GROUP BY service","SELECT service, AVG(duration_ms) FROM telemetry GROUP BY service","SELECT UPPER(service), COUNT(*) FROM telemetry GROUP BY UPPER(service)","SELECT window_start, window_end, service, COUNT(*) FROM TABLE(TUMBLE(TABLE telemetry, DESCRIPTOR(event_ts), INTERVAL '10' SECOND)) GROUP BY window_start, window_end, service"))assertNotNull(QueryGuard.analyze(t.sqlQuery(sql)),sql);
 }
 @Test void percentilesAreBoundedAggregatesAndOutputRowsMapBackToGroups()throws Exception{
  var t=table();var g=QueryGuard.analyze(t.sqlQuery("SELECT service, P95(duration_ms) AS p95, PERCENTILE(duration_ms, 0.5) AS p50 FROM telemetry GROUP BY service"));assertTrue(g.stateful);
  var row=Server.JSON.createObjectNode().put("service","checkout").put("duration_ms",748).put("event_time","2026-11-07T12:00:01Z");
  assertEquals(g.identity(row,0,0,1),g.identityFromOutput(Map.of("service","checkout","p95",748.0)));
  assertNull(g.identityFromOutput(Map.of("p95",748.0)));
  var w=QueryGuard.analyze(t.sqlQuery("SELECT window_start, service, COUNT(*) FROM TABLE(TUMBLE(TABLE telemetry, DESCRIPTOR(event_ts), INTERVAL '10' SECOND)) GROUP BY window_start, window_end, service"));
  assertEquals(w.identity(row,0,0,1),w.identityFromOutput(Map.of("window_start","2026-11-07T12:00","service","checkout")));
  assertEquals(QueryGuard.identity(List.of(1.0,"a")),QueryGuard.identity(List.of(1L,"a")),"integral doubles and longs agree");
  assertThrows(IllegalArgumentException.class,()->QueryGuard.analyze(t.sqlQuery("SELECT PERCENTILE(DISTINCT duration_ms, 0.5) FROM telemetry")));
 }
 @Test void rejectsExpandingStateAndNestedAggregates(){var t=table();for(String sql:List.of("SELECT COUNT(DISTINCT event_id) FROM telemetry","SELECT service, LISTAGG(event_id) FROM telemetry GROUP BY service","SELECT * FROM telemetry ORDER BY duration_ms LIMIT 10","SELECT MAX(n) FROM (SELECT service, COUNT(*) AS n FROM telemetry GROUP BY service)","SELECT * FROM telemetry UNION ALL SELECT * FROM telemetry"))assertThrows(IllegalArgumentException.class,()->QueryGuard.analyze(t.sqlQuery(sql)),sql);}
 @Test void refusesNewKeysButAllowsRepeatedKeysAndBoundsBytes()throws Exception {
  var guard=QueryGuard.analyze(table().sqlQuery("SELECT service, COUNT(*) FROM telemetry GROUP BY service"));var b=new SessionBudget(100,100,10000,60,100,2,1024);
  for(int i=0;i<100;i++)assertNull(guard.admit(Server.JSON.readTree("{\"service\":\"a\"}"),0,i,1,b));
  assertNull(guard.admit(Server.JSON.readTree("{\"service\":\"b\"}"),1,0,1,b));assertEquals("max_state_keys",guard.admit(Server.JSON.readTree("{\"service\":\"c\"}"),1,1,1,b));assertEquals(2,guard.status().get("key_combinations"));
  var bytes=QueryGuard.analyze(table().sqlQuery("SELECT service, COUNT(*) FROM telemetry GROUP BY service"));assertEquals("max_state_key_bytes",bytes.admit(Server.JSON.createObjectNode().put("service","x".repeat(1100)),0,0,1,b));
 }
 @Test void windowKeysUseBucketsAndRemainCumulative()throws Exception {
  var g=QueryGuard.analyze(table().sqlQuery("SELECT window_start, window_end, service, COUNT(*) FROM TABLE(TUMBLE(TABLE telemetry, DESCRIPTOR(event_ts), INTERVAL '10' SECOND)) GROUP BY window_start, window_end, service"));
  var b=new SessionBudget(100,100,10000,60,100,1,1024);
  for(String time:List.of("2026-11-07T12:00:01Z","2026-11-07T12:00:09Z"))assertNull(g.admit(Server.JSON.createObjectNode().put("service","a").put("event_time",time),0,0,1,b));
  assertEquals("max_state_keys",g.admit(Server.JSON.createObjectNode().put("service","a").put("event_time","2026-11-07T12:00:10Z"),0,1,1,b));
 }
 @Test void parallelPartitionsShareOneAdmissionLimit()throws Exception {
  var g=QueryGuard.analyze(table().sqlQuery("SELECT event_id, COUNT(*) FROM telemetry GROUP BY event_id"));var b=new SessionBudget(1000,1000,100000,60,1000,25,10000);
  var admitted=new java.util.concurrent.atomic.AtomicInteger();
  try(var pool=java.util.concurrent.Executors.newFixedThreadPool(4)){var tasks=new ArrayList<java.util.concurrent.Future<?>>();for(int part=0;part<4;part++){int p=part;tasks.add(pool.submit(()->{for(int i=0;i<100;i++)if(g.admit(Server.JSON.createObjectNode().put("event_id",p+"-"+i),p,i,1,b)==null)admitted.incrementAndGet();}));}for(var task:tasks)task.get();}
  assertEquals(25,admitted.get());assertEquals(25,g.status().get("key_combinations"));
 }
 @Test void derivedWindowClockCannotBypassBucketBudget(){
  var t=table();var query=t.sqlQuery("WITH shifted AS (SELECT event_time + INTERVAL '5' SECOND AS shifted FROM telemetry) SELECT window_start, COUNT(*) FROM TABLE(TUMBLE(TABLE shifted, DESCRIPTOR(shifted), INTERVAL '10' SECOND)) GROUP BY window_start");assertThrows(IllegalArgumentException.class,()->QueryGuard.analyze(query));
 }
}
