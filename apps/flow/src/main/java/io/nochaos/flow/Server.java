package io.nochaos.flow;

import com.fasterxml.jackson.databind.*;
import com.sun.net.httpserver.*;
import org.apache.flink.core.execution.JobClient;
import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;

public final class Server {
    static final ObjectMapper JSON = new ObjectMapper();
    private final Semaphore gate = new Semaphore(1);
    private final ExecutorService jobs = Executors.newSingleThreadExecutor();
    private final Engine engine = new Engine();
    private final Capture capture = new Capture();
    private volatile LiveCapture live;
    private volatile Continuous continuous;
    private final Path assets;
    Server(Path assets) { this.assets=assets; }
    static void send(HttpExchange x,int code,Object value) throws IOException {
        byte[] body=JSON.writeValueAsBytes(value);
        x.getResponseHeaders().set("Content-Type","application/json; charset=utf-8");
        x.getResponseHeaders().set("Cache-Control","no-store");
        x.sendResponseHeaders(code,body.length);x.getResponseBody().write(body);x.close();
    }
    static boolean sameOrigin(HttpExchange x){String origin=x.getRequestHeaders().getFirst("Origin");return origin==null||origin.equals("http://"+x.getRequestHeaders().getFirst("Host"));}
    static boolean json(HttpExchange x){return Objects.toString(x.getRequestHeaders().getFirst("Content-Type"),"").split(";",2)[0].strip().equalsIgnoreCase("application/json");}
    static Map<String,String> query(HttpExchange x){var m=new HashMap<String,String>();String q=x.getRequestURI().getRawQuery();if(q==null)return m;for(String part:q.split("&")){int i=part.indexOf('=');if(i>0)m.put(URLDecoder.decode(part.substring(0,i),java.nio.charset.StandardCharsets.UTF_8),URLDecoder.decode(part.substring(i+1),java.nio.charset.StandardCharsets.UTF_8));}return m;}
    void handle(HttpExchange x) throws IOException {
        String path=x.getRequestURI().getPath();
        if(path.equals("/api/where/validate")){validateWhere(x);return;}
        if(EngineProxy.ROLE.equals("api")&&EngineProxy.computation(path)){EngineProxy.forward(x);return;}
        if(EngineProxy.ROLE.equals("engine")&&path.startsWith("/v1/")){send(x,404,Map.of("error","Send OTLP to the ingestion API."));return;}
        if (path.equals("/api/health") && x.getRequestMethod().equals("GET")) {
            send(x,200,Map.of("status","ready","engine","Apache Flink","version",Engine.VERSION,"mode","bounded-batch","role",EngineProxy.ROLE,"partitions",Broker.PARTITIONS,"parallelism",Broker.PARALLELISM,"busy",gate.availablePermits()==0,"columns",List.of(Engine.BASE_FIELDS)));return;
        }
        if(path.equals("/api/ingest/status")&&x.getRequestMethod().equals("GET")){send(x,200,Otlp.GLOBAL.status());return;}
        if(path.startsWith("/api/continuous")){continuous(x);return;}
        if(path.startsWith("/v1/")){ingest(x);return;}
        if (path.startsWith("/api/stream/")) { stream(x);return; }
        if(path.equals("/api/capture/export")&&x.getRequestMethod().equals("GET")){
            try{send(x,200,capture.export(Objects.toString(query(x).get("capture_id"),"")));}catch(IllegalArgumentException e){send(x,404,Map.of("error",e.getMessage()));}return;
        }
        if (path.equals("/api/run") || path.equals("/api/capture")) { run(x);return; }
        String file=switch(path){case "/"->"index.html";case "/docs", "/docs/"->"docs.html";case "/docs.md"->"docs.md";case "/docs.js"->"docs.js";case "/vendor/mermaid.min.js"->"vendor/mermaid.min.js";case "/app.js"->"app.js";case "/continuous.js"->"continuous.js";case "/ui.js"->"ui.js";case "/canvas", "/canvas/"->"canvas.html";case "/canvas.js"->"canvas.js";case "/canvas.css"->"canvas.css";case "/style.css"->"style.css";case "/wordmark.js"->"wordmark.js";case "/theme-bridge.js"->"theme-bridge.js";default->null;};
        if (file==null || !x.getRequestMethod().equals("GET")) {send(x,404,Map.of("error","Route not found."));return;}
        byte[] body=Files.readAllBytes(assets.resolve(file));
        x.getResponseHeaders().set("Content-Type",file.endsWith("html")?"text/html; charset=utf-8":file.endsWith("css")?"text/css; charset=utf-8":file.endsWith("md")?"text/markdown; charset=utf-8":"text/javascript; charset=utf-8");
        x.getResponseHeaders().set("X-Content-Type-Options","nosniff");
        x.getResponseHeaders().set("Cache-Control","no-cache"); // Revalidate on every load so a rebuilt UI is never stale.
        x.sendResponseHeaders(200,body.length);x.getResponseBody().write(body);x.close();
    }
    /** Syntax check for the dynamic condition, so the editor can flag errors before a job is touched. */
    void validateWhere(HttpExchange x)throws IOException {
        if(!x.getRequestMethod().equals("POST")){send(x,405,Map.of("error","Use POST."));return;}
        if(!sameOrigin(x)){send(x,403,Map.of("error","Origin not allowed."));return;}
        byte[] bytes=x.getRequestBody().readNBytes(8193);if(bytes.length>8192){send(x,413,Map.of("error","Condition too large."));return;}
        try{JsonNode n=JSON.readTree(bytes);String where=n==null?"":n.path("where").asText("");Where.parse(where);
            var reply=new LinkedHashMap<String,Object>();reply.put("valid",true);reply.put("where",where.strip());reply.put("columns",List.of(Engine.BASE_FIELDS));send(x,200,reply);}
        catch(IllegalArgumentException e){send(x,200,Map.of("valid",false,"error",Objects.toString(e.getMessage(),"Invalid condition.")));}
        catch(Exception e){send(x,400,Map.of("error","Invalid JSON."));}
    }
    void ingest(HttpExchange x)throws IOException {
        if(!x.getRequestMethod().equals("POST")){send(x,405,Map.of("error","Use POST."));return;}
        if(!sameOrigin(x)){send(x,403,Map.of("error","Origin not allowed."));return;}
        if(!json(x)){send(x,415,Map.of("error","Only OTLP/HTTP JSON is accepted."));return;}
        byte[] bytes=x.getRequestBody().readNBytes(262145);if(bytes.length>262144){send(x,413,Map.of("error","Limit of 256 KiB."));return;}
        try{JsonNode root=JSON.readTree(bytes);if(root==null)throw new IllegalArgumentException("Empty body.");var rows=Otlp.decode(x.getRequestURI().getPath().substring(4),root);Broker.events(rows);Otlp.GLOBAL.ingest(rows);send(x,200,Map.of());}
        catch(Exception e){send(x,e instanceof IllegalArgumentException||e instanceof com.fasterxml.jackson.core.JsonProcessingException?400:503,Map.of("error",Objects.toString(e.getMessage(),"Invalid OTLP.")));}
    }
    synchronized void continuous(HttpExchange x)throws IOException {
        String path=x.getRequestURI().getPath();
        if(x.getRequestMethod().equals("GET")){send(x,200,continuous==null?Map.of("phase","idle"):continuous.status());return;}
        if(!x.getRequestMethod().equals("POST")){send(x,405,Map.of("error","Use GET or POST."));return;}
        if(!sameOrigin(x)){send(x,403,Map.of("error","Origin not allowed."));return;}
        if(!Objects.toString(x.getRequestHeaders().getFirst("Content-Type"),"").startsWith("application/json")){send(x,415,Map.of("error","Use application/json."));return;}
        byte[] bytes=x.getRequestBody().readNBytes(65537);if(bytes.length>65536){send(x,413,Map.of("error","Limit of 64 KiB."));return;}
        try {
            JsonNode n=JSON.readTree(bytes);if(n==null||!n.isObject())throw new IllegalArgumentException("Send a JSON object.");
            if(path.equals("/api/continuous/samples")){
                if(continuous==null)throw new IllegalArgumentException("Start a session first.");
                if(!n.path("row").isObject())throw new IllegalArgumentException("Send the output row in row.");
                send(x,200,continuous.samples(n.get("row")));return;
            }
            if(path.equals("/api/continuous/start")){
                if(continuous!=null&&!Set.of("failed","stopped","limited").contains(continuous.status().get("phase"))){send(x,409,Map.of("error","Stop the current session first."));return;}
                var next=new Continuous(n);next.start();continuous=next;
            }else{
                if(continuous==null)throw new IllegalArgumentException("Start a session first.");
                switch(path){case "/api/continuous/sql"->continuous.updateSQL(Engine.validateSQL(n.path("sql").asText()));case "/api/continuous/filter"->continuous.updateFilter(n);case "/api/continuous/stop"->continuous.stop();default->{send(x,404,Map.of("error","Unknown route."));return;}}
            }
            send(x,202,continuous.status());
        }catch(Exception e){send(x,400,Map.of("error",Objects.toString(e.getMessage(),"Session failed.")));}
    }
    void stream(HttpExchange x) throws IOException {
        String path=x.getRequestURI().getPath();
        if(x.getRequestMethod().equals("GET")){
            LiveCapture current=live;
            if(current==null || !path.equals("/api/stream/"+current.id)){send(x,404,Map.of("error","Capture not found."));return;}
            send(x,200,current.status());return;
        }
        if(!x.getRequestMethod().equals("POST")){send(x,405,Map.of("error","Use GET or POST."));return;}
        if(!sameOrigin(x)){send(x,403,Map.of("error","Origin not allowed."));return;}
        if(!json(x)){send(x,415,Map.of("error","Use application/json."));return;}
        LiveCapture current=live;
        if(current!=null&&path.equals("/api/stream/"+current.id+"/stop")){current.stop("user");send(x,202,current.status());return;}
        if(!path.equals("/api/stream/start")){send(x,404,Map.of("error","Capture not found."));return;}
        byte[] body=x.getRequestBody().readNBytes(8193);if(body.length>8192){send(x,413,Map.of("error","Filter too large."));return;}
        LiveCapture.Spec spec;boolean otlp;
        try {JsonNode n=JSON.readTree(body);if(n==null||!n.isObject())throw new IllegalArgumentException("Send a JSON object.");spec=LiveCapture.Spec.parse(n);String source=n.path("source").asText("synthetic");if(!source.equals("synthetic")&&!source.equals("otlp"))throw new IllegalArgumentException("Invalid source.");otlp=source.equals("otlp");}
        catch(Exception e){send(x,400,Map.of("error",Objects.toString(e.getMessage(),"Invalid JSON.")));return;}
        if(!gate.tryAcquire()){send(x,429,Map.of("error","The engine is busy with another run. Wait a few seconds and try again."));return;}
        LiveCapture next=new LiveCapture(spec,otlp);live=next;
        jobs.submit(()->{try{next.execute(capture);}finally{gate.release();}});
        send(x,202,next.status());
    }
    void run(HttpExchange x) throws IOException {
        if (!x.getRequestMethod().equals("POST")) {send(x,405,Map.of("error","Use POST."));return;}
        if (!Objects.toString(x.getRequestHeaders().getFirst("Content-Type"), "").toLowerCase(Locale.ROOT).startsWith("application/json")) {send(x,415,Map.of("error","Use application/json."));return;}
        // This is a local unauthenticated lab: browsers must originate from this server.
        if(!sameOrigin(x)){send(x,403,Map.of("error","Origin not allowed."));return;}
        byte[] body=x.getRequestBody().readNBytes(262145);
        if(body.length>262144){send(x,413,Map.of("error","Limit of 256 KiB per batch."));return;}
        JsonNode request;
        try {request=JSON.readTree(body);if(request==null)throw new IllegalArgumentException();}
        catch(Exception e){send(x,400,Map.of("error","Invalid JSON."));return;}
        if(!gate.tryAcquire()){send(x,429,Map.of("error","The engine is busy with another run. Wait a few seconds and try again."));return;}
        AtomicReference<JobClient> active=new AtomicReference<>();
        Future<Map<String,Object>> task=jobs.submit(()->{try{
            if(x.getRequestURI().getPath().equals("/api/capture"))return capture.capture(request,engine,active);
            if(request.has("capture_id")){
                var query=Server.JSON.createObjectNode();query.set("sql",request.get("sql"));query.set("rows",capture.rows(request.path("capture_id").asText()));return engine.run(query,active,10000);
            }
            return engine.run(request,active);}finally{gate.release();}});
        try {send(x,200,task.get(45,TimeUnit.SECONDS));}
        catch(TimeoutException e){task.cancel(true);if(active.get()!=null)active.get().cancel();send(x,504,Map.of("error","The batch took longer than 45 seconds. Simplify the query and try again."));}
        catch(Exception e){Throwable cause=e instanceof ExecutionException?e.getCause():e;
            String message=cause.getMessage()==null?cause.getClass().getSimpleName():cause.getMessage();
            send(x,cause instanceof IllegalArgumentException || cause instanceof org.apache.flink.table.api.ValidationException || cause instanceof org.apache.flink.table.api.SqlParserException?400:500,Map.of("error",message.substring(0,Math.min(message.length(),2500))));}
    }
    public static void main(String[] args) throws Exception {
        int port=Integer.parseInt(System.getenv().getOrDefault("PORT","8787"));
        if(System.getenv("KAFKA_BOOTSTRAP")!=null){
            Exception failure=null;for(int attempt=0;attempt<20;attempt++){try{Broker.initialize();failure=null;break;}catch(Exception e){failure=e;Thread.sleep(1000);}}if(failure!=null)throw failure;
        }
        Server app=new Server(Path.of(System.getenv().getOrDefault("PUBLIC_DIR","public")));
        if(System.getenv("KAFKA_BOOTSTRAP")!=null&&!EngineProxy.ROLE.equals("api"))app.continuous=Continuous.restore();
        HttpServer server=HttpServer.create(new InetSocketAddress("0.0.0.0",port),16);
        server.createContext("/",app::handle);server.setExecutor(Executors.newFixedThreadPool(EngineProxy.ROLE.equals("api")?24:8));server.start();
        System.out.println("Telemetry Flow / http://localhost:"+port+" / Flink "+Engine.VERSION);
    }
}
