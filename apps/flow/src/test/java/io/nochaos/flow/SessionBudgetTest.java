package io.nochaos.flow;
import org.junit.jupiter.api.Test;
import java.util.*;
import java.util.concurrent.*;
import static org.junit.jupiter.api.Assertions.*;
class SessionBudgetTest {
 @Test void rejectsInvalidBudgets()throws Exception {
  for(String json:List.of("{\"budget\":{\"max_matched\":0}}","{\"budget\":{\"seconds\":1.5}}","{\"budget\":{\"max_bytes\":8589934593}}","{\"budget\":[]}")){
   var n=Server.JSON.readTree(json);assertThrows(IllegalArgumentException.class,()->SessionBudget.parse(n));
  }
 }
 @Test void offsetsAreIndependentAndReplayDoesNotDoubleCount(){
  var ledger=new SessionBudget.Ledger(new SessionBudget(100,100,10000,60,100),Map.of(0,5L,1,9L));
  assertNull(ledger.consume(0,5,true,100,1));assertNull(ledger.consume(1,9,true,100,1));assertNull(ledger.consume(0,5,true,100,1));
  assertEquals(2,ledger.scanned.get());assertEquals(2,ledger.matched.get());assertEquals(200,ledger.bytes.get());
  ledger.consume(0,6,false,20,2);assertEquals(1,ledger.activeVersion());ledger.consume(1,10,false,20,2);assertEquals(2,ledger.activeVersion());
  assertTrue(ledger.caughtUp(Map.of(0,7L,1,11L)));assertFalse(ledger.caughtUp(Map.of(0,8L,1,11L)));
 }
 @Test void concurrentPartitionsCannotExceedGlobalMatchedBudget()throws Exception {
  var ledger=new SessionBudget.Ledger(new SessionBudget(10000,100,1000000,60,100),Map.of(0,0L,1,0L,2,0L,3,0L));
  try(var pool=Executors.newFixedThreadPool(4)){var futures=new ArrayList<Future<?>>();for(int p=0;p<4;p++){final int partition=p;futures.add(pool.submit(()->{for(int i=0;i<1000;i++)ledger.consume(partition,i,true,1,1);}));}for(var future:futures)future.get();}
  assertEquals(100,ledger.matched.get());assertEquals(4000,ledger.scanned.get());
 }
 @Test void byteBudgetIsIndependentOfFilterSelectivity(){
  var ledger=new SessionBudget.Ledger(new SessionBudget(100,100,1024,60,100),Map.of(0,0L));
  assertNull(ledger.consume(0,0,false,1000,1));assertEquals("max_bytes",ledger.consume(0,1,false,1000,1));assertEquals(1000,ledger.bytes.get());assertEquals(0,ledger.matched.get());
 }
}
