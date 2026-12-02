package io.nochaos.flow;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import org.apache.flink.api.common.eventtime.WatermarkStrategy;
import org.apache.flink.api.common.functions.RichFlatMapFunction;
import org.apache.flink.api.common.state.*;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.api.java.typeutils.RowTypeInfo;
import org.apache.flink.configuration.Configuration;
import org.apache.flink.core.execution.JobClient;
import org.apache.flink.runtime.state.*;
import org.apache.flink.streaming.api.checkpoint.CheckpointedFunction;
import org.apache.flink.streaming.api.environment.StreamExecutionEnvironment;
import org.apache.flink.table.api.*;
import org.apache.flink.table.api.bridge.java.StreamTableEnvironment;
import org.apache.flink.types.*;
import org.apache.flink.util.*;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;

/** Durable, replayable session. SQL changes rebuild state; ordered filter barriers keep the job. */
final class Continuous {
    static final ConcurrentMap<String,Continuous> REGISTRY=new ConcurrentHashMap<>();
    static final Path DIRECTORY=Path.of(System.getenv().getOrDefault("FLOW_STATE_DIR","/tmp/flow-state"));
    static final String[] FIELDS=concat(Engine.BASE_FIELDS,"source_offset","filter_version","source_partition");
    static final RowTypeInfo TYPE=new RowTypeInfo(new org.apache.flink.api.common.typeinfo.TypeInformation[]{Types.STRING,Types.LOCAL_DATE_TIME,Types.STRING,Types.STRING,Types.STRING,Types.DOUBLE,Types.DOUBLE,Types.INT,Types.STRING,Types.STRING,Types.STRING,Types.STRING,Types.STRING,Types.STRING,Types.STRING,Types.LONG,Types.LONG,Types.INT},FIELDS);
    static final int SAMPLES_PER_KEY=3,SAMPLE_KEYS=1000,RECENT_EVENTS=2000;
    private static String[] concat(String[] base,String... extra){var all=new ArrayList<>(Arrays.asList(base));all.addAll(Arrays.asList(extra));return all.toArray(String[]::new);}
    final String id;
    final long startOffset,created;
    final Map<Integer,Long> startOffsets;
    private Map<Integer,Long> targetOffsets=Map.of(),ruleOffsets=Map.of();
    final SessionBudget budget;
    private volatile SessionBudget.Ledger ledger;
    private volatile String limitReason;
    private volatile long generation;
    private final java.util.concurrent.atomic.AtomicLong lastSample=new java.util.concurrent.atomic.AtomicLong();
    final Selector initial;
    private String sql,requestedSQL,error,plan="";
    private volatile String phase="starting";
    private int version=1,requestedVersion=1,filterVersion=1;
    private long changes,evictions;
    private Selector current;
    private long ruleOffset=-1;
    private volatile boolean stop,restart;
    private volatile JobClient job;
    private List<String> columns=List.of();
    private final ArrayDeque<Map<String,Object>> rows=new ArrayDeque<>();
    private final ArrayDeque<JsonNode> inputs=new ArrayDeque<>();
    /** Drill-down memory: a few recent events per group key and recent events by id. Bounded. */
    private final LinkedHashMap<String,ArrayDeque<JsonNode>> samples=new LinkedHashMap<>(64,.75f,true);
    private final Map<String,Long> sampleCounts=new HashMap<>();
    private final LinkedHashMap<String,JsonNode> recent=new LinkedHashMap<>(64,.75f,false);
    private Thread worker;
    private ScheduledExecutorService watchdog,monitor;
    private final LiveProgress progress=new LiveProgress();
    private volatile QueryGuard guard;
    private volatile long lastReadAt,lastReadDelay,outputAt,versionStartedAt,endedAt;

    Continuous(JsonNode n)throws Exception {this(UUID.randomUUID().toString(),Broker.offsets(false),System.currentTimeMillis(),Selector.parse(n),Engine.validateSQL(n.path("sql").asText()),SessionBudget.parse(n));}
    private Continuous(String id,Map<Integer,Long> start,long created,Selector selector,String sql,SessionBudget budget){
        this.id=id;this.startOffsets=Map.copyOf(start);this.startOffset=start.get(0);this.budget=budget;this.ledger=new SessionBudget.Ledger(budget,start);this.created=created;this.initial=selector;this.current=selector;this.sql=sql;this.requestedSQL=sql;
    }
    record Pipeline(StreamExecutionEnvironment env,StreamTableEnvironment table,Table query,QueryGuard guard){}
    Pipeline pipeline(String querySQL){
        var config=new Configuration();config.setString("rest.bind-address","127.0.0.1");config.setString("rest.bind-port","0");
        config.setString("restart-strategy.type","fixed-delay");config.setString("restart-strategy.fixed-delay.attempts","3");config.setString("restart-strategy.fixed-delay.delay","1 s");
        config.setString("execution.checkpointing.storage","filesystem");config.setString("execution.checkpointing.dir",DIRECTORY.resolve("checkpoints").resolve(id).toUri().toString());
        var env=StreamExecutionEnvironment.getExecutionEnvironment(config);env.setParallelism(Broker.PARALLELISM);env.enableCheckpointing(2000);
        env.getCheckpointConfig().setCheckpointTimeout(30000);env.getCheckpointConfig().setMinPauseBetweenCheckpoints(500);
        var stream=env.fromSource(Broker.source(startOffsets,"flow-"+id),WatermarkStrategy.<String>forBoundedOutOfOrderness(java.time.Duration.ofSeconds(5)).withTimestampAssigner((json,previous)->{try{var n=Server.JSON.readTree(json);return n.path("kind").asText().equals("event")?java.time.Instant.parse(n.path("row").path("event_time").asText()).toEpochMilli():previous;}catch(Exception e){throw new IllegalArgumentException("Invalid event timestamp",e);}}).withIdleness(java.time.Duration.ofSeconds(5)),"durable-telemetry").uid("telemetry-source")
            .keyBy(json->Server.JSON.readTree(json).path("partition").asInt()).flatMap(new Filter(id,initial,generation)).returns(TYPE).uid("ordered-filter");
        var table=StreamTableEnvironment.create(env);table.getConfig().set("table.exec.state.ttl","0 ms");
        table.getConfig().set("table.exec.mini-batch.enabled","true");table.getConfig().set("table.exec.mini-batch.allow-latency","100 ms");table.getConfig().set("table.exec.mini-batch.size","5000");table.getConfig().set("table.optimizer.agg-phase-strategy","TWO_PHASE");table.getConfig().set("table.exec.resource.default-parallelism",Integer.toString(Broker.PARALLELISM));
        Percentile.register(table);
        table.createTemporaryView("telemetry",table.fromDataStream(stream,Schema.newBuilder().fromRowDataType(Engine.SCHEMA).column("source_offset",DataTypes.BIGINT()).column("filter_version",DataTypes.BIGINT()).column("source_partition",DataTypes.INT()).columnByExpression("event_ts","event_time").watermark("event_ts","SOURCE_WATERMARK()").build()));
        var query=table.sqlQuery(Engine.validateSQL(querySQL));var admitted=QueryGuard.analyze(query);
        query.explain(); // Validate the physical plan after admission, before touching a running version.
        return new Pipeline(env,table,query,admitted);
    }
    void start()throws Exception {pipeline(sql);persist(true);REGISTRY.put(id,this);launch();}
    private void launch(){worker=new Thread(this::loop,"continuous-"+id);worker.setDaemon(true);worker.start();}
    synchronized void persist(boolean active)throws Exception {
        Files.createDirectories(DIRECTORY);var n=Server.JSON.createObjectNode().put("id",id).put("start_offset",startOffset).put("created",created).put("sql",requestedSQL).put("version",requestedVersion).put("filter_version",filterVersion).put("active",active);
        initial.json(n);n.put("current_env",current.env).put("current_service",current.service).put("current_resource",current.resource).put("current_where",current.where);
        n.put("topic",Broker.TOPIC);n.set("start_offsets",Server.JSON.valueToTree(startOffsets));n.set("budget",Server.JSON.valueToTree(budget.json()));
        Path temp=DIRECTORY.resolve("session.tmp"),dest=DIRECTORY.resolve("session.json");Files.writeString(temp,n.toString());Files.move(temp,dest,StandardCopyOption.REPLACE_EXISTING,StandardCopyOption.ATOMIC_MOVE);
    }
    static Continuous restore()throws Exception {
        var file=DIRECTORY.resolve("session.json");if(!Files.exists(file))return null;var n=Server.JSON.readTree(Files.readString(file));if(!n.path("active").asBoolean())return null;
        if(!n.path("topic").asText().equals(Broker.TOPIC))throw new IllegalStateException("The session belongs to another Kafka topic.");
        var c=new Continuous(n.path("id").asText(),Broker.parseOffsets(n.path("start_offsets")),n.path("created").asLong(),Selector.from(n),n.path("sql").asText(),SessionBudget.parse(n));
        c.version=c.requestedVersion=n.path("version").asInt(1);c.filterVersion=n.path("filter_version").asInt(1);c.current=new Selector(n.path("current_env").asText(),n.path("current_service").asText(),n.path("current_resource").asText(""),n.path("current_where").asText(""));REGISTRY.put(c.id,c);c.launch();return c;
    }
    synchronized void updateSQL(String next)throws Exception {
        if(stop||limitReason!=null)throw new IllegalArgumentException("The session has ended. Start a new one.");if(restart||phase.equals("starting"))throw new IllegalArgumentException("Wait for the pending version to apply, then try again.");
        if(ledger.scanned.get()>budget.maxReplayEvents())throw new IllegalArgumentException("The history exceeds the replay budget. The current version stays active; start a new session to use this SQL.");
        pipeline(next);requestedSQL=next;requestedVersion++;persist(true);restart=true;phase="applying";cancelJob();
    }
    synchronized void updateFilter(JsonNode n)throws Exception {
        if(stop||limitReason!=null)throw new IllegalArgumentException("The session has ended. Start a new one.");if(!phase.equals("running"))throw new IllegalArgumentException("Wait for the session to finish rebuilding, then try again.");
        Selector next=Selector.parse(n);
        ruleOffsets=Broker.rule(id,filterVersion+1,next);ruleOffset=ruleOffsets.get(0);filterVersion++;current=next;persist(true);
    }
    synchronized void observedRule(int partition,long offset,int revision,Selector selector,long jobGeneration)throws Exception {
        if(jobGeneration!=generation||stop||limitReason!=null)return;
        // Recover a committed barrier even if the engine died before persisting its manifest.
        if(revision>filterVersion){filterVersion=revision;current=selector;ruleOffsets=Map.of();persist(true);}
        if(revision==filterVersion){var updated=new TreeMap<>(ruleOffsets);updated.put(partition,offset);ruleOffsets=updated;ruleOffset=updated.getOrDefault(0,-1L);}
    }
    private void cancelJob(){try{if(job!=null)job.cancel();}catch(IllegalStateException ignored){/* MiniCluster may already be closed by collectAsync. */}}
    synchronized void stop()throws Exception {stop=true;phase=worker==null||!worker.isAlive()?"stopped":"stopping";persist(false);cancelJob();}
    private synchronized void limited(String reason){
        if(stop||limitReason!=null)return;limitReason=reason;phase="limiting";
        try{persist(false);}catch(Exception e){error="Could not save the stop: "+e.getMessage();}
        watchdog.schedule(()->{stop=true;cancelJob();},3500,TimeUnit.MILLISECONDS);
    }
    boolean observe(int partition,long offset,JsonNode row,long rule,long bytes,long jobGeneration,long brokerTimestamp){
        if(stop||restart||limitReason!=null||jobGeneration!=generation)return false;
        long readTime=System.currentTimeMillis();
        if(brokerTimestamp>0){lastReadDelay=Math.max(0,readTime-brokerTimestamp);lastReadAt=readTime;}
        QueryGuard admission=guard;
        if(row!=null){String reason=admission.admit(row,partition,offset,rule,budget);if(reason!=null){limited(reason);return false;}}
        String exceeded=ledger.consume(partition,offset,row!=null,bytes,rule);
        if(exceeded!=null){limited(exceeded);return false;}
        long now=System.currentTimeMillis(),previous=lastSample.get();
        if(row!=null){
            if(now-previous>=100&&lastSample.compareAndSet(previous,now))synchronized(this){if(inputs.size()==30)inputs.removeFirst();inputs.addLast(row.deepCopy());}
            remember(admission,row,partition,offset,rule);
        }
        if(phase.equals("replaying")&&ledger.caughtUp(targetOffsets))phase="running";
        return true;
    }
    /** Keeps a bounded trail so any output row can be traced back to concrete events. */
    private synchronized void remember(QueryGuard admission,JsonNode row,int partition,long offset,long rule){
        ObjectNode copy=row.deepCopy();copy.put("source_offset",offset).put("source_partition",partition).put("filter_version",rule);
        String eventId=row.path("event_id").asText(null);
        if(eventId!=null){if(recent.size()>=RECENT_EVENTS)recent.remove(recent.keySet().iterator().next());recent.put(eventId,copy);}
        if(admission==null||!admission.stateful)return;
        String key=admission.identity(row,partition,offset,rule);if(key==null)return;
        sampleCounts.merge(key,1L,Long::sum);
        var bucket=samples.get(key);
        if(bucket==null){if(samples.size()>=SAMPLE_KEYS){String oldest=samples.keySet().iterator().next();samples.remove(oldest);sampleCounts.remove(oldest);}bucket=new ArrayDeque<>();samples.put(key,bucket);}
        if(bucket.size()==SAMPLES_PER_KEY)bucket.removeFirst();bucket.addLast(copy);
    }
    /** Drill-down for one output row: the originating event or a few events of its group. */
    synchronized Map<String,Object> samples(JsonNode outputRow){
        var result=new LinkedHashMap<String,Object>();result.put("version",version);
        QueryGuard admission=guard;
        if(admission==null||!admission.stateful){
            String eventId=outputRow.path("event_id").asText(null);JsonNode event=eventId==null?null:recent.get(eventId);
            result.put("mode","event");result.put("available",event!=null);result.put("event",event);
            result.put("reason",event!=null?null:eventId==null?"The output has no event_id. Select event_id to trace each row back to its source event.":"The event is no longer in the recent memory of "+RECENT_EVENTS+" events.");
            return result;
        }
        @SuppressWarnings("unchecked") Map<String,Object> row=Server.JSON.convertValue(outputRow,Map.class);
        String key=admission.identityFromOutput(row);
        result.put("mode","group");
        if(key==null){result.put("available",false);result.put("reason","The grouping columns are not in the output unchanged. Add the GROUP BY columns (and window_start for windows) to the SELECT to see samples.");return result;}
        var bucket=samples.get(key);
        JsonNode keyNode;try{keyNode=Server.JSON.readTree(key);}catch(Exception e){keyNode=TextNode.valueOf(key);}
        result.put("available",bucket!=null);result.put("key",keyNode);result.put("seen",sampleCounts.getOrDefault(key,0L));result.put("samples",bucket==null?List.of():new ArrayList<>(bucket));result.put("limit",SAMPLES_PER_KEY);
        if(bucket==null)result.put("reason","No recent events for this key in this SQL version.");
        return result;
    }
    synchronized void accept(Row row){
        var result=new LinkedHashMap<String,Object>();for(int i=0;i<columns.size();i++){Object v=row.getField(i);result.put(columns.get(i),v==null||v instanceof Number||v instanceof Boolean?v:v.toString());}
        changes++;outputAt=System.currentTimeMillis();
        if(row.getKind()==RowKind.DELETE||row.getKind()==RowKind.UPDATE_BEFORE){rows.removeFirstOccurrence(result);return;}
        if(rows.size()==200){rows.removeFirst();evictions++;}rows.addLast(result);
    }
    synchronized Map<String,Object> status(){
        var s=new LinkedHashMap<String,Object>();s.put("id",id);s.put("phase",phase);s.put("version",version);s.put("requested_version",requestedVersion);s.put("filter_version",ledger.activeVersion());s.put("requested_filter_version",filterVersion);s.put("rule_offset",ruleOffset);s.put("start_offset",startOffset);s.put("processed_offset",ledger.offsets.get(0));s.put("replay_target_offset",targetOffsets.getOrDefault(0,startOffset));s.put("matched",ledger.matched.get());s.put("changes",changes);s.put("preview_evictions",evictions);s.put("rows",new ArrayList<>(rows));s.put("columns",columns);s.put("input",new ArrayList<>(inputs));s.put("sql",sql);s.put("requested_sql",requestedSQL);s.put("env",current.env);s.put("service",current.service);s.put("resource",current.resource);s.put("where",current.where);s.put("filter",current.describe());s.put("job_id",job==null?null:job.getJobID().toString());s.put("error",error);s.put("plan",plan);s.put("state_policy","SQL: session replay; filter: accumulated state, use filter_version in GROUP BY; no silent state expiry");s.put("expires_at",created+budget.seconds()*1000L);s.put("start_offsets",startOffsets);s.put("processed_offsets",ledger.positions());s.put("rule_offsets",ruleOffsets);s.put("partitions",startOffsets.size());s.put("parallelism",Broker.PARALLELISM);s.put("scanned",ledger.scanned.get());s.put("processed_bytes",ledger.bytes.get());s.put("budget",budget.json());s.put("limit_reason",limitReason);s.put("result_complete",false);s.put("result_mode","live-preview");s.put("sql_elapsed_ms",versionStartedAt==0?0:Math.max(0,(endedAt==0?System.currentTimeMillis():endedAt)-versionStartedAt));s.put("session_elapsed_ms",Math.max(0,(endedAt==0?System.currentTimeMillis():endedAt)-created));s.put("query_guard",guard==null?Map.of():guard.status());s.put("samples",Map.of("keys",samples.size(),"recent_events",recent.size(),"per_key",SAMPLES_PER_KEY));s.put("progress",progress.status(System.currentTimeMillis(),!stop&&limitReason==null&&!phase.equals("failed"),generation,lastReadDelay,lastReadAt,outputAt));return s;
    }
    private void loop(){
        watchdog=Executors.newSingleThreadScheduledExecutor();watchdog.schedule(()->limited("seconds"),Math.max(1,created+budget.seconds()*1000L-System.currentTimeMillis()),TimeUnit.MILLISECONDS);
        monitor=Executors.newSingleThreadScheduledExecutor();
        monitor.scheduleWithFixedDelay(()->{
            if(System.currentTimeMillis()>=created+budget.seconds()*1000L)limited("seconds");
            long epoch=generation;var current=ledger;
            try{var end=Broker.offsets(false);if(epoch==generation)progress.sample(System.currentTimeMillis(),epoch,end,current.positions(),current.scanned.get());}
            catch(Exception e){progress.failed();}
        },0,1,TimeUnit.SECONDS);
        try{
            while(!stop){
                if(System.currentTimeMillis()-created>budget.seconds()*1000L){limited("seconds");stop=true;break;}
                if(Broker.offsets(true).entrySet().stream().anyMatch(e->e.getValue()>startOffsets.get(e.getKey())))throw new IllegalStateException("Replay unavailable: the session start is past Kafka retention. No data was skipped silently. Start a new session.");
                String querySQL; synchronized(this){querySQL=requestedSQL;generation++;versionStartedAt=System.currentTimeMillis();endedAt=0;version=requestedVersion;sql=querySQL;restart=false;rows.clear();inputs.clear();samples.clear();sampleCounts.clear();recent.clear();changes=evictions=0;lastReadAt=lastReadDelay=outputAt=0;ledger=new SessionBudget.Ledger(budget,startOffsets);lastSample.set(0);error=null;phase="replaying";targetOffsets=Broker.offsets(false);job=null;}
                var p=pipeline(querySQL);synchronized(this){guard=p.guard;columns=p.query.getResolvedSchema().getColumnNames();plan=p.query.explain();}
                var output=p.table.toChangelogStream(p.query);
                try(var iterator=output.collectAsync()){
                    job=p.env.executeAsync("flow-continuous-"+id+"-v"+version);
                    synchronized(this){if(stop||restart)job.cancel();}
                    while(!stop&&!restart&&iterator.hasNext()){Row next=iterator.next();synchronized(this){if(!restart)accept(next);}}
                }catch(Exception e){synchronized(this){if(!stop&&!restart)throw e;}}
                if(!stop&&!restart)throw new IllegalStateException("The continuous job ended unexpectedly. Start a new session.");
            }
        }catch(Exception e){e.printStackTrace();synchronized(this){phase="failed";error=Objects.toString(e.getMessage(),e.toString());}}
        finally{endedAt=System.currentTimeMillis();monitor.shutdownNow();watchdog.shutdownNow();synchronized(this){if(stop)phase=limitReason==null?"stopped":"limited";}cancelJob();REGISTRY.remove(id,this);}
    }
    static final class Filter extends RichFlatMapFunction<String,Row> {
        final String session;final Selector initial;final long generation;
        transient ValueState<String> checkpointedRule;
        transient Map<Integer,Rule> cache;
        record Rule(Selector selector,long revision){}
        Filter(String session,String env,String service){this(session,new Selector(env,service,""),0);}
        Filter(String session,Selector initial,long generation){this.session=session;this.initial=initial;this.generation=generation;}
        @Override public void open(org.apache.flink.api.common.functions.OpenContext context)throws Exception {
            checkpointedRule=getRuntimeContext().getState(new ValueStateDescriptor<>("partition-filter-rule",Types.STRING));cache=new HashMap<>();
        }
        public void flatMap(String json,Collector<Row> out)throws Exception {
            JsonNode n=Server.JSON.readTree(json);int partition=n.path("partition").asInt();long offset=n.path("offset").asLong();JsonNode row=null;
            if(cache==null)cache=new HashMap<>(); // Pure unit tests can exercise the same barrier semantics.
            Rule rule=cache.get(partition);
            if(rule==null){String saved=checkpointedRule==null?null:checkpointedRule.value();if(saved==null)rule=new Rule(initial,1);else{var r=Server.JSON.readTree(saved);rule=new Rule(Selector.from(r),r.path("revision").asLong());}cache.put(partition,rule);}
            if(n.path("kind").asText().equals("rule")&&session.equals(n.path("session").asText())){
                rule=new Rule(Selector.from(n),n.path("version").asLong());cache.put(partition,rule);
                var owner=REGISTRY.get(session);if(owner!=null)owner.observedRule(partition,offset,(int)rule.revision,rule.selector,generation);
                if(checkpointedRule!=null)checkpointedRule.update(rule.selector.json(Server.JSON.createObjectNode()).put("revision",rule.revision).toString());
            }else if(n.path("kind").asText().equals("event")){JsonNode r=n.path("row");if(rule.selector.matches(r))row=r;}
            var owner=REGISTRY.get(session);if(owner!=null&&!owner.observe(partition,offset,row,rule.revision,n.path("bytes").asLong(),generation,n.path("broker_timestamp").asLong()))return;
            if(row!=null){Row base=Engine.row(row,1);Row expanded=new Row(Engine.BASE+3);for(int i=0;i<Engine.BASE;i++)expanded.setField(i,base.getField(i));expanded.setField(Engine.BASE,offset);expanded.setField(Engine.BASE+1,rule.revision);expanded.setField(Engine.BASE+2,partition);out.collect(expanded);}
        }
    }
}
