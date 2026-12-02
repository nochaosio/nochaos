package io.nochaos.flow;

import com.fasterxml.jackson.databind.JsonNode;
import org.apache.flink.table.api.Table;
import java.lang.reflect.*;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;

/** Conservative admission guard over the validated relational tree, pinned to Flink 2.2.1.
 * Reflection crosses the planner-loader classloader; unknown operators fail closed.
 * Derived grouping expressions use their input tuple, an upper bound on group cardinality.
 */
final class QueryGuard {
    record Key(String field,long windowMillis,long offsetMillis) {
        Object value(JsonNode row,int partition,long offset,long version){
            Object value=switch(field){case "source_partition"->partition;case "source_offset"->offset;case "filter_version"->version;default->row.path(field);};
            if(windowMillis>0){long time=Instant.parse(row.path("event_time").asText()).toEpochMilli();return Math.floorDiv(time-offsetMillis,windowMillis);}
            return value;
        }
    }
    final List<Key> keys;
    final boolean stateful;
    private final Set<String> seen=new HashSet<>();
    private long keyBytes;
    private QueryGuard(List<Key> keys,boolean stateful){this.keys=List.copyOf(keys);this.stateful=stateful;}
    static QueryGuard analyze(Table query){
        try{var analysis=new Analysis();analysis.visit(call(query.getQueryOperation(),"getCalciteTree"));return new QueryGuard(new ArrayList<>(analysis.keys),analysis.aggregates>0);}
        catch(IllegalArgumentException e){throw e;}
        catch(Exception e){throw new IllegalArgumentException("Could not validate the cost of this plan. Use a simple projection, filter or aggregation query.",e);}
    }
    /** Canonical form shared by admission and by drill-down lookups from output rows:
     * integral numbers print without a fraction, so 1 (input) and 1.0 (SQL DOUBLE) agree. */
    static Object canonical(Object v){
        if(v instanceof JsonNode n){if(n.isMissingNode()||n.isNull())return null;if(n.isNumber())return canonical(n.asDouble());if(n.isBoolean())return n.asBoolean();if(n.isTextual())return n.asText();return n.toString();}
        if(v instanceof Number n){double d=n.doubleValue();return d==Math.rint(d)&&Math.abs(d)<1e15?(Object)Long.valueOf((long)d):(Object)Double.valueOf(d);}
        return v;
    }
    static String identity(List<Object> values){var out=new ArrayList<>();for(Object v:values)out.add(canonical(v));return Server.JSON.valueToTree(out).toString();}
    /** Group identity of one admitted input event, or null when the query keeps no group state. */
    String identity(JsonNode row,int partition,long offset,long version){
        if(!stateful)return null;
        var values=new ArrayList<>();for(var key:keys)values.add(key.value(row,partition,offset,version));return identity(values);
    }
    /** Rebuilds the identity from an output row, when the grouping columns appear unchanged in the output. */
    String identityFromOutput(Map<String,Object> row){
        if(!stateful)return null;
        var values=new ArrayList<>();
        for(var key:keys){
            if(key.windowMillis()>0){Object start=row.get("window_start");if(start==null)return null;
                long ms;try{ms=java.time.LocalDateTime.parse(start.toString().replace("Z","")).toInstant(java.time.ZoneOffset.UTC).toEpochMilli();}catch(Exception e){return null;}
                values.add(Math.floorDiv(ms-key.offsetMillis(),key.windowMillis()));continue;}
            if(key.windowMillis()<0)return null;
            if(!row.containsKey(key.field()))return null;
            values.add(row.get(key.field()));
        }
        return identity(values);
    }
    synchronized String admit(JsonNode row,int partition,long offset,long version,SessionBudget budget){
        if(!stateful||(keys.isEmpty()&&!seen.isEmpty()))return null;
        String identity=identity(row,partition,offset,version);if(seen.contains(identity))return null;
        long bytes=identity.getBytes(StandardCharsets.UTF_8).length;
        if(seen.size()>=budget.maxStateKeys())return "max_state_keys";
        if(bytes>budget.maxStateKeyBytes()-keyBytes)return "max_state_key_bytes";
        seen.add(identity);keyBytes+=bytes;return null;
    }
    synchronized Map<String,Object> status(){
        var described=new ArrayList<Map<String,Object>>();for(var k:keys){var m=new LinkedHashMap<String,Object>();m.put("field",k.field());m.put("window_ms",k.windowMillis());described.add(m);}
        var s=new LinkedHashMap<String,Object>();s.put("stateful",stateful);s.put("key_combinations",seen.size());s.put("key_bytes",keyBytes);s.put("policy","conservative-input-keys-per-sql-version");s.put("keys",described);return s;
    }
    private static Object call(Object target,String method,Object... args)throws ReflectiveOperationException {
        Class<?>[] types=Arrays.stream(args).map(a->a instanceof Class<?>?Class.class:a.getClass()).toArray(Class<?>[]::new);
        Method m=target.getClass().getMethod(method,types);return m.invoke(target,args);
    }
    @SuppressWarnings("unchecked") private static List<Object> list(Object target,String method)throws ReflectiveOperationException{return (List<Object>)call(target,method);}
    private static IllegalArgumentException denied(String detail){return new IllegalArgumentException("Query rejected by the state limit: "+detail);}
    private static final class Analysis {
        final Set<Key> keys=new LinkedHashSet<>();int aggregates,nodes;
        List<Set<Key>> visit(Object node)throws ReflectiveOperationException {
            if(++nodes>512)throw denied("plan too complex.");
            String type=(String)call(node,"getRelTypeName");var inputs=list(node,"getInputs");
            if(type.endsWith("TableScan")){
                var result=new ArrayList<Set<Key>>();for(Object field:list(call(node,"getRowType"),"getFieldNames")){
                    String name=field.toString();if(!Arrays.asList(Continuous.FIELDS).contains(name))throw denied("unsupported source.");result.add(Set.of(new Key(name,0,0)));
                }return result;
            }
            if(inputs.size()!=1)throw denied("joins, unions and multiple sources are not allowed.");
            var source=visit(inputs.getFirst());
            if(type.equals("LogicalProject")){
                var result=new ArrayList<Set<Key>>();for(Object expr:list(node,"getProjects"))result.add(expression(expr,source));return result;
            }
            if(type.equals("LogicalFilter")){expression(call(node,"getCondition"),source);return source;}
            if(type.contains("WatermarkAssigner"))return source;
            if(type.equals("LogicalAggregate")){
                if(++aggregates>1)throw denied("nested aggregations are not allowed.");
                if(list(node,"getGroupSets").size()!=1)throw denied("GROUPING SETS, ROLLUP and CUBE are not allowed.");
                var result=new ArrayList<Set<Key>>();
                for(Object index:list(call(node,"getGroupSet"),"asList")){var refs=source.get(((Number)index).intValue());keys.addAll(refs);result.add(refs);}
                for(Object agg:list(node,"getAggCallList")){
                    String name=call(call(agg,"getAggregation"),"getName").toString().toUpperCase(Locale.ROOT);
                    if((boolean)call(agg,"isDistinct")||!(Set.of("COUNT","SUM","$SUM0","SUM0","AVG","MIN","MAX").contains(name)||Percentile.NAMES.contains(name)))throw denied("use COUNT, SUM, AVG, MIN, MAX, PERCENTILE, P50, P95 or P99 without DISTINCT; collections are not allowed.");
                    result.add(Set.of());
                }return result;
            }
            if(type.equals("LogicalTableFunctionScan")){
                Object function=call(node,"getCall");String name=call(call(function,"getOperator"),"getName").toString();
                if(!name.equalsIgnoreCase("TUMBLE"))throw denied("only TUMBLE windows are allowed.");
                var operands=list(function,"getOperands");long size=((Number)call(operands.get(2),"getValueAs",Long.class)).longValue();
                long offset=operands.size()>3?((Number)call(operands.get(3),"getValueAs",Long.class)).longValue():0;
                if(size<1000||size>86400000)throw denied("the window must be between 1 second and 24 hours.");
                var descriptor=list(operands.get(1),"getOperands");
                String clock=call(descriptor.getFirst(),"getValueAs",String.class).toString();
                var fields=list(call(inputs.getFirst(),"getRowType"),"getFieldNames");int index=fields.indexOf(clock);
                if(index<0||!source.get(index).equals(Set.of(new Key("event_time",0,0))))throw denied("use event_ts as the window clock.");
                String intervalType=call(call(operands.get(2),"getType"),"getSqlTypeName").toString();
                if(intervalType.contains("YEAR")||intervalType.contains("MONTH"))throw denied("use a window with a fixed duration.");
                var result=new ArrayList<>(source);var window=Set.of(new Key("event_time",size,offset));result.add(window);result.add(window);result.add(window);return result;
            }
            throw denied("operator "+type+" is not supported; remove ordering, ranking or row expansion.");
        }
        Set<Key> expression(Object expr,List<Set<Key>> source)throws ReflectiveOperationException {
            if(++nodes>512)throw denied("expression too complex.");
            String type=expr.getClass().getSimpleName();
            if(type.equals("RexInputRef"))return source.get(((Number)call(expr,"getIndex")).intValue());
            if(type.equals("RexLiteral"))return Set.of();
            if(type.equals("RexCall")){
                if(!(boolean)call(call(expr,"getOperator"),"isDeterministic"))throw denied("non-deterministic expressions are not allowed.");
                var refs=new LinkedHashSet<Key>();for(Object operand:list(expr,"getOperands"))refs.addAll(expression(operand,source));
                // A derived clock can split one raw bucket into several actual windows.
                if(refs.remove(new Key("event_time",0,0)))refs.add(new Key("event_time",-1,0));return refs;
            }
            throw denied("expression "+type+" is not supported.");
        }
    }
}
