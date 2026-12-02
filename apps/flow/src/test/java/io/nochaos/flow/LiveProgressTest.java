package io.nochaos.flow;
import org.junit.jupiter.api.Test;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
class LiveProgressTest {
 @Test void aggregatesPartitionsAndResetsOnReplay(){var p=new LiveProgress();p.sample(1000,1,Map.of(0,100L,1,100L),Map.of(0,89L,1,79L),50);var s=p.status(1000,true,1,10,990,0);assertEquals(30L,s.get("backlog_positions"));p.sample(2000,1,Map.of(0,110L,1,110L),Map.of(0,109L,1,109L),100);s=p.status(2000,true,1,20,1990,1950);assertEquals(20L,s.get("incoming_positions_per_second"));assertEquals(50L,s.get("read_events_per_second"));assertEquals(0L,s.get("backlog_positions"));assertEquals(50L,s.get("output_age_ms"));assertEquals(false,p.status(2000,true,2,0,0,0).get("available"));p.sample(3000,2,Map.of(0,110L),Map.of(0,5L),5);assertEquals(0L,p.status(3000,true,2,0,0,0).get("read_events_per_second"));}
 @Test void staleFailedOrStoppedCannotLookLive(){var p=new LiveProgress();assertNull(p.status(1000,true,1,0,0,0).get("backlog_positions"));p.sample(1000,1,Map.of(0,10L),Map.of(0,9L),10);assertEquals(false,p.status(7000,true,1,0,0,0).get("available"));p.failed();assertNull(p.status(2000,true,1,0,0,0).get("backlog_positions"));p.sample(3000,1,Map.of(0,10L),Map.of(0,9L),10);assertNull(p.status(3000,false,1,0,0,0).get("read_events_per_second"));}
}
