package io.nochaos.flow;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import org.apache.flink.connector.datagen.source.GeneratorFunction;
import java.time.Instant;
import java.util.*;

/** Limited OTLP/HTTP JSON adapter for spans, logs and gauge/sum points. */
final class Otlp {
 static final Otlp GLOBAL=new Otlp();
 record Entry(long sequence,String json){}
 final ArrayDeque<Entry> buffer=new ArrayDeque<>();
 final LinkedHashMap<String,Map<String,Object>> resources=new LinkedHashMap<>();
 final Map<String,Long> counts=new LinkedHashMap<>();
 /** Attribute keys seen recently, per signal, so the UI can offer them without guessing. */
 final Map<String,LinkedHashMap<String,Long>> attributeKeys=new LinkedHashMap<>();
 long sequence,evicted,lastReceived;
 static ObjectNode attrs(JsonNode list){
  ObjectNode out=Server.JSON.createObjectNode();
  for(JsonNode item:list){JsonNode value=item.path("value");String key=item.path("key").asText();
   if(value.has("stringValue"))out.set(key,value.get("stringValue"));else if(value.has("intValue"))out.put(key,value.path("intValue").asLong());else if(value.has("doubleValue"))out.set(key,value.get("doubleValue"));else if(value.has("boolValue"))out.set(key,value.get("boolValue"));
  }return out;
 }
 static String timestamp(JsonNode n){try{long ns=Long.parseLong(n.asText());return Instant.ofEpochSecond(ns/1000000000L,ns%1000000000L).toString();}catch(Exception e){throw new IllegalArgumentException("Invalid OTLP timestamp.");}}
 static List<ObjectNode> decode(String signal,JsonNode root){
  String groups=switch(signal){case "traces"->"resourceSpans";case "logs"->"resourceLogs";case "metrics"->"resourceMetrics";default->throw new IllegalArgumentException("Unknown signal.");};
  if(!root.path(groups).isArray())throw new IllegalArgumentException("Expected "+groups);
  List<ObjectNode> result=new ArrayList<>();
  for(var group:root.path(groups)){
   ObjectNode resource=attrs(group.path("resource").path("attributes"));
   String scopes=switch(signal){case "traces"->"scopeSpans";case "logs"->"scopeLogs";default->"scopeMetrics";};
   for(var scope:group.path(scopes)){
    String records=switch(signal){case "traces"->"spans";case "logs"->"logRecords";default->"metrics";};
    for(var record:scope.path(records)){
     if(signal.equals("metrics")){
      JsonNode data=record.has("gauge")?record.get("gauge"):record.get("sum");
      if(data==null)throw new IllegalArgumentException("Only gauge and sum metrics are accepted.");
      for(var point:data.path("dataPoints"))result.add(normalize(signal,resource,point,record.path("name").asText()));
     }else result.add(normalize(signal,resource,record,signal.equals("traces")?record.path("name").asText():"log"));
     if(result.size()>1000)throw new IllegalArgumentException("Maximum of 1000 events per export.");
    }
   }
  }for(var row:result){JsonNode res=row.remove("resource");if(row.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8).length>8192)throw new IllegalArgumentException("Normalized event exceeds 8 KiB.");if(res!=null)row.set("resource",res);}return result;
 }
 static ObjectNode normalize(String signal,ObjectNode resource,JsonNode record,String name){
  ObjectNode row=Server.JSON.createObjectNode(), attributes=resource.deepCopy();attributes.setAll(attrs(record.path("attributes")));
  row.put("event_id",UUID.randomUUID().toString());row.put("service",resource.path("service.name").asText("unknown"));row.put("environment",resource.path("deployment.environment.name").asText(resource.path("env").asText("unknown")));
  row.put("signal",signal.equals("traces")?"span":signal.equals("logs")?"log":"metric");row.put("metric",name);
  row.put("event_time",timestamp(record.path(signal.equals("traces")?"startTimeUnixNano":"timeUnixNano")));
  if(signal.equals("traces")){long duration=record.path("endTimeUnixNano").asLong()-record.path("startTimeUnixNano").asLong();if(duration<0)throw new IllegalArgumentException("Negative duration.");row.put("duration_ms",duration/1000000.0);row.put("value",1);
   int code=record.path("status").path("code").asInt(0);row.put("span_status",code==2?"ERROR":code==1?"OK":"UNSET");}
  if(signal.equals("metrics")){if(!record.has("asDouble")&&!record.has("asInt"))throw new IllegalArgumentException("Data point without a value.");double v=record.has("asDouble")?record.path("asDouble").asDouble():record.path("asInt").asDouble();if(!Double.isFinite(v))throw new IllegalArgumentException("Non-finite value.");row.put("value",v);}
  // Correlation identifiers are first-class columns; they stay out of attributes to avoid duplication.
  if(record.hasNonNull("traceId")&&!record.path("traceId").asText().isEmpty())row.put("trace_id",record.path("traceId").asText());
  if(record.hasNonNull("spanId")&&!record.path("spanId").asText().isEmpty())row.put("span_id",record.path("spanId").asText());
  if(signal.equals("logs")){row.put("body",record.path("body").path("stringValue").asText());if(record.hasNonNull("severityText")&&!record.path("severityText").asText().isEmpty())row.put("severity",record.path("severityText").asText());else if(record.has("severityNumber"))row.put("severity",severity(record.path("severityNumber").asInt()));}
  if(attributes.has("http.response.status_code"))row.put("status_code",attributes.get("http.response.status_code").asInt());row.set("attributes",attributes);
  // The OTLP resource on its own, so filters can tell it from span/log/point attributes (Selector, Where resource.<key>).
  row.set("resource",resource);return row;
 }
 static String severity(int number){return number<=0?null:number<=4?"TRACE":number<=8?"DEBUG":number<=12?"INFO":number<=16?"WARN":number<=20?"ERROR":"FATAL";}
 synchronized void ingest(List<ObjectNode> rows){
  for(var row:rows){
   if(buffer.size()==4096){buffer.removeFirst();evicted++;}buffer.addLast(new Entry(++sequence,row.toString()));
   String signal=row.path("signal").asText();counts.merge(signal,1L,Long::sum);lastReceived=System.currentTimeMillis();
   String instance=row.path("attributes").path("service.instance.id").asText(row.path("service").asText());
   if(!resources.containsKey(instance)&&resources.size()>=100)resources.remove(resources.keySet().iterator().next());
   resources.put(instance,Map.of("instance",instance,"service",row.path("service").asText(),"env",row.path("environment").asText(),"last_seen_ms",lastReceived,"signal",signal));
   var keys=attributeKeys.computeIfAbsent(signal,s->new LinkedHashMap<>());
   row.path("attributes").fieldNames().forEachRemaining(key->{if(keys.size()<200||keys.containsKey(key))keys.merge(key,1L,Long::sum);});
  }
 }
 synchronized long tail(){return sequence;}
 synchronized Map<String,Object> status(){
  var keys=new LinkedHashMap<String,Object>();attributeKeys.forEach((signal,map)->keys.put(signal,new ArrayList<>(map.keySet())));
  var m=new LinkedHashMap<String,Object>();m.put("received",sequence);m.put("signals",new LinkedHashMap<>(counts));m.put("resources",new ArrayList<>(resources.values()));m.put("buffered",buffer.size());m.put("buffer_capacity",4096);m.put("buffer_evictions",evicted);m.put("last_received_ms",lastReceived);m.put("attribute_keys",keys);m.put("columns",List.of(Engine.BASE_FIELDS));return m;
 }
 static final class Reader implements GeneratorFunction<Long,String>{
  long cursor;
  Reader(long cursor){this.cursor=cursor;}
  public String map(Long ignored){synchronized(GLOBAL){
   Entry first=GLOBAL.buffer.peekFirst();if(first!=null&&cursor<first.sequence-1){long gap=first.sequence-cursor-1;cursor=first.sequence-1;return "!lost:"+gap;}
   for(Entry e:GLOBAL.buffer)if(e.sequence>cursor){cursor=e.sequence;return e.json;}
   return "";
  }}
 }
}
