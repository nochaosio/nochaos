package io.nochaos.flow;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import org.apache.flink.api.common.RuntimeExecutionMode;
import org.apache.flink.api.common.eventtime.WatermarkStrategy;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.api.connector.source.util.ratelimit.RateLimiterStrategy;
import org.apache.flink.connector.datagen.source.DataGeneratorSource;
import org.apache.flink.streaming.api.environment.StreamExecutionEnvironment;
import org.apache.flink.core.execution.JobClient;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;

/** Rate-limited live source in Flink, bounded debug retention outside the data plane. */
final class LiveCapture {
    record Spec(Selector selector,int seconds,int rate,int maxRows,int maxBytes,int lookbackSeconds) {
        Spec(String env,String service,int seconds,int rate){this(new Selector(env,service,""),seconds,rate,64,1048576,0);}
        Spec(String env,String service,int seconds,int rate,int maxRows,int maxBytes){this(new Selector(env,service,""),seconds,rate,maxRows,maxBytes,0);}
        static Spec parse(JsonNode n) {
            Selector selector=Selector.parse(n);
            return new Spec(selector,integer(n,"seconds",5,1,60),integer(n,"rate",200,10,1000),integer(n,"max_rows",64,1,10000),integer(n,"max_bytes",1048576,1024,8388608),integer(n,"lookback_seconds",0,0,300));
        }
        static int integer(JsonNode n,String key,int fallback,int min,int max){
            if(!n.has(key))return fallback;
            if(!n.get(key).isIntegralNumber() || !n.get(key).canConvertToInt() || n.get(key).asInt()<min || n.get(key).asInt()>max)
                throw new IllegalArgumentException(key+" must be between "+min+" and "+max+".");
            return n.get(key).asInt();
        }
        String env(){return selector.env;}String service(){return selector.service;}
    }
    final String id=UUID.randomUUID().toString();
    final Spec spec;
    final boolean otlp;
    private long sourceLost,retainedBytes,finished;
    private final long started=System.currentTimeMillis();
    private final ArrayDeque<JsonNode> ring=new ArrayDeque<>();
    private long scanned,matched;
    private String phase="starting", error, captureId, reason="budget";
    private volatile boolean stop;
    private volatile JobClient job;
    private Map<Integer,Long> startOffsets=Map.of();
    LiveCapture(Spec spec){this(spec,false);}
    LiveCapture(Spec spec,boolean otlp){this.spec=spec;this.otlp=otlp;}

    synchronized Map<String,Object> status(){
        var m=new LinkedHashMap<String,Object>();
        m.put("id",id);m.put("phase",phase);m.put("scanned",scanned);m.put("matched",matched);m.put("captured",ring.size());m.put("omitted",matched-ring.size());m.put("partial",matched>ring.size());m.put("source",otlp?"otlp":"synthetic-stream");m.put("source_lost",sourceLost);m.put("counts_complete",phase.equals("completed")&&sourceLost==0&&!stop);
        m.put("max_rows",spec.maxRows);m.put("max_bytes",spec.maxBytes);m.put("retained_bytes",retainedBytes);m.put("target_rate",spec.rate);m.put("event_budget",spec.rate*spec.seconds);m.put("seconds",spec.seconds);m.put("lookback_seconds",spec.lookbackSeconds);m.put("elapsed_ms",(finished==0?System.currentTimeMillis():finished)-started);
        m.put("job_id",job==null?null:job.getJobID().toString());m.put("capture_id",captureId);m.put("error",error);m.put("reason",reason);m.put("filter",spec.selector.describe());m.put("env",spec.selector.env);m.put("service",spec.selector.service);m.put("resource",spec.selector.resource);m.put("where",spec.selector.where);m.put("start_offsets",startOffsets);
        ArrayNode rows=Server.JSON.createArrayNode();ring.descendingIterator().forEachRemaining(r->rows.add(r.deepCopy()));m.put("rows",rows);return m;
    }
    synchronized void stop(String reason){
        if(phase.equals("completed")||phase.equals("stopped")||phase.equals("failed"))return;
        this.reason=reason;stop=true;phase="stopping";if(job!=null)job.cancel();
    }
    private synchronized void accept(String packet)throws Exception{
        if(packet.isEmpty())return;
        if(packet.startsWith("!lost:")){sourceLost+=Long.parseLong(packet.substring(6));return;}
        scanned++;
        if(packet.startsWith("1")){
            matched++;String json=packet.substring(1);int bytes=json.getBytes(java.nio.charset.StandardCharsets.UTF_8).length;
            if(retainedBytes+bytes>spec.maxBytes){stop("max_bytes");return;}
            retainedBytes+=bytes;ring.addLast(Server.JSON.readTree(json));
            if(ring.size()>=spec.maxRows)stop("max_rows");
        }
    }
    void execute(Capture captures){
        var watchdog=Executors.newSingleThreadScheduledExecutor();
        watchdog.schedule(()->stop("deadline"),spec.seconds+20,TimeUnit.SECONDS);
        try {
            if(stop)return;
            var config=new org.apache.flink.configuration.Configuration();
            config.setString("rest.bind-address","127.0.0.1");config.setString("rest.bind-port","0");
            var env=StreamExecutionEnvironment.getExecutionEnvironment(config);env.setRuntimeMode(RuntimeExecutionMode.STREAMING);env.setParallelism(otlp?Broker.PARALLELISM:1);
            final String prefix=id;final Selector selector=spec.selector;
            var source=new DataGeneratorSource<String>(otlp?new Otlp.Reader(Otlp.GLOBAL.tail()):i->event(prefix,i), (long)spec.rate*spec.seconds,RateLimiterStrategy.perSecond(spec.rate),Types.STRING);
            boolean kafka=otlp&&System.getenv("KAFKA_BOOTSTRAP")!=null;
            if(kafka)startOffsets=spec.lookbackSeconds>0?Broker.offsetsAt(System.currentTimeMillis()-spec.lookbackSeconds*1000L):Broker.offsets(false);
            // Every source record is evaluated by this Flink operator. Unmatched records
            // emit only a count marker; only matching payloads leave the operator.
            var input=kafka
                ?env.fromSource(Broker.source(startOffsets,"capture-"+id),WatermarkStrategy.noWatermarks(),"telemetry-kafka").map(json->{var n=Server.JSON.readTree(json);return n.path("kind").asText().equals("event")?n.path("row").toString():"";}).returns(Types.STRING)
                :env.fromSource(source,WatermarkStrategy.noWatermarks(),"telemetry-live");
            var filtered=input
                .map(json->{if(json.isEmpty()||json.startsWith("!lost:"))return json;var n=Server.JSON.readTree(json);return selector.matches(n)?"1"+json:"0";}).returns(Types.STRING).name("debug-filter");
            try(var iterator=filtered.collectAsync()){
                job=env.executeAsync("hot-debug-"+id);
                if(kafka)watchdog.schedule(()->stop("time_limit"),spec.seconds,TimeUnit.SECONDS);
                synchronized(this){if(stop)job.cancel();else phase="capturing";}
                while(!stop && iterator.hasNext())accept(iterator.next());
            }
        }catch(Exception e){synchronized(this){if(!stop){error=Objects.toString(e.getMessage(),e.getClass().getSimpleName());phase="failed";}}}
        finally {
            watchdog.shutdownNow();
            synchronized(this){
                finished=System.currentTimeMillis();
                if(!phase.equals("failed")){
                    ArrayNode rows=Server.JSON.createArrayNode();ring.descendingIterator().forEachRemaining(rows::add);
                    captureId=captures.retain(rows,spec.selector);phase=stop&&Set.of("user","deadline").contains(reason)?"stopped":"completed";
                }
            }
        }
    }
    static String event(String prefix,long i){
        var n=Server.JSON.createObjectNode();n.put("event_id",prefix+"-"+i);n.put("event_time",Instant.now().toString());
        n.put("environment",i%5==0?"staging":"prod");n.put("service",new String[]{"checkout-api","payments","inventory","api-gateway"}[(int)(i%4)]);
        n.put("signal","span");n.put("metric","http.request");n.put("value",1);n.put("duration_ms",20+i%700);n.put("status_code",i%7==0?503:200);n.put("span_status",i%7==0?"ERROR":"OK");n.put("trace_id",String.format("%032x",i));
        n.putObject("attributes").put("method",i%2==0?"GET":"POST").put("route","/orders");return n.toString();
    }
}
