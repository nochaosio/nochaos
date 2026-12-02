package io.nochaos.flow;

import com.sun.net.httpserver.HttpExchange;
import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.*;

/** The public process never hosts Flink jobs. Engine failures do not stop OTLP ingestion. */
final class EngineProxy {
    static final String ROLE=System.getenv().getOrDefault("FLOW_ROLE","all");
    static final String URL=System.getenv().getOrDefault("FLOW_ENGINE_URL","http://engine:8787");
    private static final HttpClient CLIENT=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    static boolean computation(String path){return path.equals("/api/run")||path.startsWith("/api/capture")||path.startsWith("/api/stream/")||path.startsWith("/api/continuous");}
    static void forward(HttpExchange x)throws IOException {
        String origin=x.getRequestHeaders().getFirst("Origin");
        if(origin!=null&&!origin.equals("http://"+x.getRequestHeaders().getFirst("Host"))){Server.send(x,403,Map.of("error","Origin not allowed."));return;}
        if(!Set.of("GET","POST").contains(x.getRequestMethod())){Server.send(x,405,Map.of("error","Use GET or POST."));return;}
        byte[] body=x.getRequestBody().readNBytes(262145);if(body.length>262144){Server.send(x,413,Map.of("error","Limit of 256 KiB."));return;}
        try{
            var request=HttpRequest.newBuilder(URI.create(URL+x.getRequestURI().toString())).timeout(Duration.ofSeconds(50))
                .method(x.getRequestMethod(),body.length==0?HttpRequest.BodyPublishers.noBody():HttpRequest.BodyPublishers.ofByteArray(body));
            String type=x.getRequestHeaders().getFirst("Content-Type");if(type!=null)request.header("Content-Type",type);
            var response=CLIENT.send(request.build(),HttpResponse.BodyHandlers.ofByteArray());
            x.getResponseHeaders().set("Content-Type",response.headers().firstValue("Content-Type").orElse("application/json"));x.getResponseHeaders().set("Cache-Control","no-store");
            x.sendResponseHeaders(response.statusCode(),response.body().length);x.getResponseBody().write(response.body());x.close();
        }catch(InterruptedException e){Thread.currentThread().interrupt();Server.send(x,503,Map.of("error","Telemetry flow engine is unavailable. Ingestion continues; reload in a minute."));}
        catch(IOException e){Server.send(x,503,Map.of("error","Telemetry flow engine is unavailable. Ingestion continues; reload in a minute."));}
    }
}
