package io.nochaos.flow;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.*;
import java.util.concurrent.atomic.*;

/** Explicit admission budgets, independent of the number of rows shown by the browser. */
record SessionBudget(long maxScanned,long maxMatched,long maxBytes,int seconds,long maxReplayEvents,long maxStateKeys,long maxStateKeyBytes) {
    SessionBudget(long scanned,long matched,long bytes,int seconds,long replay){this(scanned,matched,bytes,seconds,replay,10000,8388608);}
    static SessionBudget parse(JsonNode request){
        JsonNode n=request.path("budget");if(!n.isMissingNode()&&!n.isObject())throw new IllegalArgumentException("budget must be an object.");
        return new SessionBudget(number(n,"max_scanned",10_000_000,1,100_000_000),number(n,"max_matched",1_000_000,1,10_000_000),
            number(n,"max_bytes",536870912L,1024,8589934592L),(int)number(n,"seconds",3600,1,3600),number(n,"max_replay_events",1_000_000,1,10_000_000),number(n,"max_state_keys",10000,1,100000),number(n,"max_state_key_bytes",8388608,1024,67108864));
    }
    private static long number(JsonNode n,String key,long fallback,long min,long max){if(!n.has(key))return fallback;var v=n.get(key);if(!v.isIntegralNumber()||!v.canConvertToLong()||v.asLong()<min||v.asLong()>max)throw new IllegalArgumentException(key+" must be between "+min+" and "+max+".");return v.asLong();}
    Map<String,Object> json(){return Map.of("max_scanned",maxScanned,"max_matched",maxMatched,"max_bytes",maxBytes,"seconds",seconds,"max_replay_events",maxReplayEvents,"max_state_keys",maxStateKeys,"max_state_key_bytes",maxStateKeyBytes);}
    static final class Ledger {
        final SessionBudget budget;final AtomicLong scanned=new AtomicLong(),matched=new AtomicLong(),bytes=new AtomicLong();
        final AtomicLongArray offsets,versions;
        Ledger(SessionBudget budget,Map<Integer,Long> start){this.budget=budget;int size=Collections.max(start.keySet())+1;offsets=new AtomicLongArray(size);versions=new AtomicLongArray(size);start.forEach((p,o)->{offsets.set(p,o-1);versions.set(p,1);});}
        /** Returns a reason only when a record cannot be admitted. Replayed positions do not consume the budget twice. */
        String consume(int partition,long offset,boolean selected,long size,long version){
            long previous;do{previous=offsets.get(partition);if(offset<=previous)return null;}while(!offsets.compareAndSet(partition,previous,offset));
            versions.set(partition,version);
            if(!reserve(scanned,1,budget.maxScanned))return "max_scanned";
            if(!reserve(bytes,size,budget.maxBytes))return "max_bytes";
            if(selected&&!reserve(matched,1,budget.maxMatched))return "max_matched";
            return null;
        }
        static boolean reserve(AtomicLong counter,long amount,long limit){long before;do{before=counter.get();if(amount>limit-before)return false;}while(!counter.compareAndSet(before,before+amount));return true;}
        Map<Integer,Long> positions(){var r=new TreeMap<Integer,Long>();for(int p=0;p<offsets.length();p++)r.put(p,offsets.get(p));return r;}
        long activeVersion(){long v=Long.MAX_VALUE;for(int p=0;p<versions.length();p++)v=Math.min(v,versions.get(p));return v;}
        boolean caughtUp(Map<Integer,Long> target){for(var e:target.entrySet())if(offsets.get(e.getKey())<e.getValue()-1)return false;return true;}
    }
}
