package io.nochaos.flow;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
class LiveCaptureTest {
 @Test void boundsAndFilterAreMandatory() throws Exception {
  for(String json:new String[]{"{}","{\"env\":\"prod\",\"rate\":100001}","{\"env\":\"prod\",\"seconds\":61}","{\"env\":\"prod\",\"seconds\":1.5}"}){
   var n=Server.JSON.readTree(json);assertThrows(IllegalArgumentException.class,()->LiveCapture.Spec.parse(n));
  }
 }
 @Test void actualStreamingJobFiltersEveryGeneratedEvent(){
  var captures=new Capture();var live=new LiveCapture(new LiveCapture.Spec("prod","",1,20));live.execute(captures);
  var status=live.status();assertEquals("completed",status.get("phase"),status.toString());assertEquals(20L,status.get("scanned"));assertEquals(16L,status.get("matched"));assertNotNull(status.get("job_id"));
  var rows=captures.rows(status.get("capture_id").toString());assertEquals(16,rows.size());for(var row:rows)assertEquals("prod",row.path("environment").asText());
 }
 @Test void captureStopsAtConfiguredCountAndKeepsFirstMatches(){
  var captures=new Capture();var live=new LiveCapture(new LiveCapture.Spec("prod","",2,100,5,1048576));live.execute(captures);
  var status=live.status();assertEquals("completed",status.get("phase"),status.toString());assertEquals("max_rows",status.get("reason"));assertEquals(5,status.get("captured"));
  var rows=captures.rows(status.get("capture_id").toString());assertTrue(rows.get(4).path("event_id").asText().endsWith("-1"));
 }
 @Test void byteBudgetNeverOverflows(){
  var live=new LiveCapture(new LiveCapture.Spec("prod","",2,100,1000,1024));live.execute(new Capture());var s=live.status();assertEquals("max_bytes",s.get("reason"));assertTrue((long)s.get("retained_bytes")<=1024);assertTrue((int)s.get("captured")>0);
 }
 @Test void stopBeforeStartingDoesNotLaunchJob(){
  var live=new LiveCapture(new LiveCapture.Spec("prod","",10,1000));live.stop("user");live.execute(new Capture());var status=live.status();assertEquals("stopped",status.get("phase"));assertEquals(0L,status.get("scanned"));assertNull(status.get("job_id"));
 }
}
