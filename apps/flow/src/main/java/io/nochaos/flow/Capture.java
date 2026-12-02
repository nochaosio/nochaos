package io.nochaos.flow;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import org.apache.flink.core.execution.JobClient;

/** Bounded debug snapshots over a provided or synthetic batch. The selector is applied with the
 * same predicate engine as the live filter; retention and ordering run inside Flink. */
final class Capture {
    private String id;
    private ArrayNode retained;
    private long expires;
    private Selector selector;
    Map<String,Object> capture(JsonNode request, Engine engine, AtomicReference<JobClient> job) throws Exception {
        Selector filter;
        try{filter=Selector.parse(request);}catch(IllegalArgumentException e){throw new IllegalArgumentException(e.getMessage().startsWith("Set env")?"Set env, service.name, resource attributes or a condition before capturing.":e.getMessage());}
        ArrayNode source;
        boolean synthetic=!request.has("rows");
        if(synthetic){
            source=Server.JSON.createArrayNode();
            String[] services={"checkout-api","payments","inventory","api-gateway"};
            for(int i=0;i<500;i++){
                ObjectNode row=source.addObject();row.put("event_id","debug-"+i);row.put("event_time",Instant.now().minusMillis((500-i)*10L).toString());
                row.put("service",services[i%4]);row.put("environment",i%5==0?"staging":"prod");row.put("duration_ms",20+i%700);row.put("status_code",i%7==0?503:200);
                row.put("signal","span");row.put("metric","http.request");row.put("value",1);row.put("span_status",i%7==0?"ERROR":"OK");row.put("trace_id",String.format("%032x",i));row.putObject("attributes").put("method",i%2==0?"GET":"POST").put("route","/orders");
            }
        }else{
            if(!request.get("rows").isArray())throw new IllegalArgumentException("rows must be an array.");
            source=(ArrayNode)request.get("rows");
        }
        if(source.size()>500)throw new IllegalArgumentException("Limit of 500 events per local capture.");
        ArrayNode selected=Server.JSON.createArrayNode();
        for(JsonNode row:source){if(!row.isObject())throw new IllegalArgumentException("Each record must be a JSON object.");if(filter.matches(row))selected.add(row);}
        long matched=selected.size();
        List<Map<String,Object>> output=List.of();Object jobId=null;
        if(matched>0){
            ObjectNode query=Server.JSON.createObjectNode();query.put("sql","SELECT * FROM telemetry ORDER BY event_time DESC LIMIT 64");query.set("rows",selected);
            Map<String,Object> result=engine.run(query,job,500);
            @SuppressWarnings("unchecked") var rows=(List<Map<String,Object>>)result.get("rows");output=rows;jobId=result.get("job_id");
        }
        // Preserve normalized values, including JSON attributes, for subsequent SQL.
        ArrayNode snapshot=Server.JSON.createArrayNode();
        for(var row:output){
            ObjectNode normalized=Server.JSON.valueToTree(row);
            normalized.put("event_time",java.time.LocalDateTime.parse(row.get("event_time").toString()).toInstant(java.time.ZoneOffset.UTC).toString());
            normalized.set("attributes",Server.JSON.readTree(row.get("attributes").toString()));snapshot.add(normalized);
        }
        String captureId=UUID.randomUUID().toString();
        synchronized(this){id=captureId;retained=snapshot.deepCopy();expires=System.currentTimeMillis()+300000;selector=filter;}
        Map<String,Object> response=new LinkedHashMap<>();response.put("capture_id",captureId);response.put("rows",snapshot);response.put("scanned",source.size());response.put("matched",matched);response.put("captured",snapshot.size());response.put("omitted",matched-snapshot.size());response.put("partial",matched>snapshot.size());response.put("broad",matched>source.size()/4);response.put("expires_in_s",300);response.put("source",synthetic?"synthetic":"uploaded");response.put("job_id",jobId);response.put("filter",filter.describe());
        return response;
    }
    synchronized String retain(ArrayNode rows){return retain(rows,null);}
    /** Live captures hand over their rows and the selector that produced them, so exports describe the right filter. */
    synchronized String retain(ArrayNode rows,Selector filter) {
        if(rows.size()>10000)throw new IllegalArgumentException("Limit of 10000 retained records.");
        id=UUID.randomUUID().toString();retained=rows.deepCopy();expires=System.currentTimeMillis()+300000;selector=filter;return id;
    }
    synchronized JsonNode rows(String captureId){
        if(id==null || !id.equals(captureId) || System.currentTimeMillis()>expires)throw new IllegalArgumentException("The capture expired or was replaced. Capture again.");
        return retained.deepCopy();
    }
    /** Full retained snapshot for export; the same five-minute validity as queries. */
    synchronized Map<String,Object> export(String captureId){
        var result=new LinkedHashMap<String,Object>();result.put("capture_id",captureId);result.put("rows",rows(captureId));result.put("count",retained.size());result.put("filter",selector==null?null:selector.describe());result.put("expires_in_s",Math.max(0,(expires-System.currentTimeMillis())/1000));return result;
    }
}
