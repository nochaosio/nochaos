package io.nochaos.flow;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.Serializable;
import java.util.*;
import java.util.regex.Pattern;

/** The dynamic filter: exact env and service.name, any resource attributes
 * (key=value pairs, '*' as a wildcard) and an optional Where condition, all optional
 * but at least one set. One instance travels inside rule barriers and checkpoints; it
 * is evaluated per event before SQL admission, so every part shares the same
 * versioned semantics. Resource attributes match the event's OTLP resource only
 * (the {@code resource} object Otlp keeps), not the span, log or point attributes;
 * events without it (uploaded JSON) fall back to {@code attributes}. */
final class Selector implements Serializable {
    static final int MAX_PAIRS=20;
    final String env,service,resource,where;
    private transient Where compiled;
    private transient List<Pair> pairs;
    record Pair(String key,String value,Pattern glob) implements Serializable {
        boolean matches(String v){return v!=null&&(glob==null?value.equals(v):glob.matcher(v).matches());}
    }
    Selector(String env,String service,String where){this(env,service,"",where);}
    Selector(String env,String service,String resource,String where){
        this.env=Objects.toString(env,"").strip();this.service=Objects.toString(service,"").strip();
        this.resource=Objects.toString(resource,"").strip();this.where=Objects.toString(where,"").strip();
        if(this.env.isEmpty()&&this.service.isEmpty()&&this.resource.isEmpty()&&this.where.isEmpty())
            throw new IllegalArgumentException("Set env, service.name, resource attributes or a condition.");
        if(this.env.length()>2000||this.service.length()>2000||this.resource.length()>2000)
            throw new IllegalArgumentException("env, service.name and resource attributes accept up to 2000 characters.");
        pairs=pairs(this.resource); // Fails fast on syntax errors.
        compiled=Where.parse(this.where);
    }
    /** "k8s.namespace.name=shop, host.name=web-*" -> pairs. A value may be quoted ('a,b'). */
    static List<Pair> pairs(String text){
        var out=new ArrayList<Pair>();if(text==null||text.isBlank())return out;
        var items=new ArrayList<String>();var sb=new StringBuilder();boolean quoted=false;
        for(char c:text.toCharArray()){if(c=='\''){quoted=!quoted;sb.append(c);}else if(c==','&&!quoted){items.add(sb.toString());sb.setLength(0);}else sb.append(c);}
        if(quoted)throw new IllegalArgumentException("Resource attributes: a quote is not closed.");
        items.add(sb.toString());
        for(String raw:items){
            String item=raw.strip();if(item.isEmpty())continue;
            int eq=item.indexOf('=');
            if(eq<=0)throw new IllegalArgumentException("Resource attributes: use key=value, e.g. k8s.namespace.name=shop (got '"+item+"').");
            String key=item.substring(0,eq).strip(),value=item.substring(eq+1).strip();
            if(!key.matches("[A-Za-z_][A-Za-z0-9_.\\-]*"))throw new IllegalArgumentException("Resource attributes: invalid key '"+key+"'.");
            if(value.length()>=2&&value.startsWith("'")&&value.endsWith("'"))value=value.substring(1,value.length()-1);
            Pattern glob=null;
            if(value.indexOf('*')>=0){var re=new StringBuilder("^");for(String part:value.split("\\*",-1)){if(re.length()>1)re.append(".*");re.append(Pattern.quote(part));}glob=Pattern.compile(re.append('$').toString());}
            out.add(new Pair(key,value,glob));
            if(out.size()>MAX_PAIRS)throw new IllegalArgumentException("Resource attributes: at most "+MAX_PAIRS+" pairs.");
        }
        return out;
    }
    static Selector parse(JsonNode n){return new Selector(Engine.text(n,"env",""),Engine.text(n,"service.name",""),Engine.text(n,"resource",""),Engine.text(n,"where",""));}
    /** The value of a resource attribute of an event, or null. */
    static String resourceValue(JsonNode row,String key){
        JsonNode r=row.path("resource");JsonNode v=r.isObject()?r.path(key):row.path("attributes").path(key);
        return v.isMissingNode()||v.isNull()?null:v.isTextual()?v.asText():v.toString();
    }
    boolean matches(JsonNode row){
        if(!env.isEmpty()&&!env.equals(row.path("environment").asText()))return false;
        if(!service.isEmpty()&&!service.equals(row.path("service").asText()))return false;
        if(!resource.isEmpty()){List<Pair> p=pairs;if(p==null){p=pairs(resource);pairs=p;}for(Pair x:p)if(!x.matches(resourceValue(row,x.key())))return false;}
        if(where.isEmpty())return true;
        Where w=compiled;if(w==null){w=Where.parse(where);compiled=w;}
        return w.matches(row);
    }
    ObjectNode json(ObjectNode target){return target.put("env",env).put("service",service).put("resource",resource).put("where",where);}
    static Selector from(JsonNode n){return new Selector(n.path("env").asText(""),n.path("service").asText(""),n.path("resource").asText(""),n.path("where").asText(""));}
    /** Human-readable summary for status and logs. */
    String describe(){
        var sb=new StringBuilder();
        if(!env.isEmpty())sb.append("env=").append(env);
        if(!service.isEmpty())sb.append(sb.isEmpty()?"":" AND ").append("service.name=").append(service);
        if(!resource.isEmpty())sb.append(sb.isEmpty()?"":" AND ").append("resource{").append(resource).append('}');
        if(!where.isEmpty())sb.append(sb.isEmpty()?"":" AND ").append('(').append(where).append(')');
        return sb.toString();
    }
    @Override public boolean equals(Object o){return o instanceof Selector s&&s.env.equals(env)&&s.service.equals(service)&&s.resource.equals(resource)&&s.where.equals(where);}
    @Override public int hashCode(){return Objects.hash(env,service,resource,where);}
    @Override public String toString(){return describe();}
}
