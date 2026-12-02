package io.nochaos.flow;

import java.util.*;

/** Cached source diagnostics. Offset gaps include Kafka control records, not only events. */
final class LiveProgress {
    private long sampledAt,previousAt,previousEnd,previousRead,epoch=-1;
    private long backlog;private double incomingRate,readRate;
    private String error;
    synchronized void sample(long now,long generation,Map<Integer,Long> end,Map<Integer,Long> processed,long read){
        long total=end.values().stream().mapToLong(Long::longValue).sum();long pending=0;
        for(var e:end.entrySet())pending+=Math.max(0,e.getValue()-processed.getOrDefault(e.getKey(),-1L)-1);
        if(epoch==generation&&previousAt>0&&now>previousAt&&read>=previousRead){double seconds=(now-previousAt)/1000.0;incomingRate=Math.max(0,total-previousEnd)/seconds;readRate=(read-previousRead)/seconds;}
        else{incomingRate=0;readRate=0;}
        epoch=generation;previousAt=sampledAt=now;previousEnd=total;previousRead=read;backlog=pending;error=null;
    }
    synchronized void failed(){error="Kafka measurement unavailable";}
    synchronized Map<String,Object> status(long now,boolean active,long generation,long delay,long readAt,long outputAt){
        boolean fresh=sampledAt>0&&now-sampledAt<=5000&&error==null&&epoch==generation;
        var n=new LinkedHashMap<String,Object>();n.put("available",fresh);n.put("active",active);n.put("sampled_at",sampledAt==0?null:sampledAt);n.put("sample_age_ms",sampledAt==0?null:Math.max(0,now-sampledAt));n.put("error",error);
        n.put("backlog_positions",fresh?backlog:null);n.put("incoming_positions_per_second",fresh&&active?Math.round(incomingRate):null);n.put("read_events_per_second",fresh&&active?Math.round(readRate):null);
        n.put("last_read_delay_ms",readAt>0?delay:null);n.put("last_read_at",readAt>0?readAt:null);n.put("output_updated_at",outputAt>0?outputAt:null);n.put("output_age_ms",outputAt>0?Math.max(0,now-outputAt):null);
        n.put("scope","kafka-to-filter; not SQL completion");return n;
    }
}
