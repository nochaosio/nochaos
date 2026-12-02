package qa;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.api.common.Attributes;
import io.opentelemetry.api.metrics.DoubleHistogram;
import io.opentelemetry.api.metrics.LongCounter;
import io.opentelemetry.api.trace.*;
import io.opentelemetry.context.Context;
import io.opentelemetry.context.Scope;
import io.opentelemetry.context.propagation.TextMapGetter;
import io.opentelemetry.instrumentation.logback.appender.v1_0.OpenTelemetryAppender;
import io.opentelemetry.sdk.OpenTelemetrySdk;
import io.opentelemetry.sdk.autoconfigure.AutoConfiguredOpenTelemetrySdk;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.concurrent.Executors;

// Instrumentação MANUAL: SDK via autoconfigure (variáveis OTEL_*), spans
// SERVER/CLIENT criados no código, propagação W3C injetada à mão, métricas
// manuais e logs Logback -> OTLP pelo OpenTelemetryAppender (com trace_id).
public class App {
  private static final Logger log = LoggerFactory.getLogger(App.class);
  static OpenTelemetrySdk otel;
  static Tracer tracer;
  static LongCounter reqs;
  static DoubleHistogram dur;
  static final HttpClient client = HttpClient.newHttpClient();
  static final TextMapGetter<HttpExchange> GETTER = new TextMapGetter<>() {
    public Iterable<String> keys(HttpExchange c) { return c.getRequestHeaders().keySet(); }
    public String get(HttpExchange c, String k) { return c == null ? null : c.getRequestHeaders().getFirst(k); }
  };

  public static void main(String[] args) throws Exception {
    otel = AutoConfiguredOpenTelemetrySdk.initialize().getOpenTelemetrySdk();
    OpenTelemetryAppender.install(otel);
    tracer = otel.getTracer("qa.manual");
    reqs = otel.getMeter("qa.manual").counterBuilder("qa.requests").build();
    dur = otel.getMeter("qa.manual").histogramBuilder("qa.request.duration").setUnit("ms").build();
    HttpServer s = HttpServer.create(new InetSocketAddress(8080), 0);
    s.setExecutor(Executors.newFixedThreadPool(8));
    s.createContext("/", App::handle);
    s.start();
    Runtime.getRuntime().addShutdownHook(new Thread(() -> { s.stop(0); otel.close(); }));
  }

  static void handle(HttpExchange ex) throws java.io.IOException {
    String path = ex.getRequestURI().getPath();
    String q = ex.getRequestURI().getQuery();
    String i = q != null && q.startsWith("i=") ? q.substring(2) : "0";
    long t0 = System.nanoTime();
    Context parent = otel.getPropagators().getTextMapPropagator().extract(Context.current(), ex, GETTER);
    Span span = tracer.spanBuilder("GET " + path).setParent(parent).setSpanKind(SpanKind.SERVER)
        .setAttribute("http.request.method", "GET").setAttribute("http.route", path).setAttribute("url.path", path).startSpan();
    int code = 200;
    try (Scope ignored = span.makeCurrent()) {
      if (path.equals("/work")) {
        Span c = tracer.spanBuilder("GET").setSpanKind(SpanKind.CLIENT).setAttribute("http.request.method", "GET")
            .setAttribute("server.address", "qa-langs-downstream").setAttribute("url.full", "http://qa-langs-downstream/").startSpan();
        try (Scope s2 = c.makeCurrent()) {
          HttpRequest.Builder b = HttpRequest.newBuilder(URI.create("http://qa-langs-downstream/"));
          otel.getPropagators().getTextMapPropagator().inject(Context.current(), b, (bb, k, v) -> bb.header(k, v));
          HttpResponse<String> r = client.send(b.build(), HttpResponse.BodyHandlers.ofString());
          c.setAttribute("http.response.status_code", r.statusCode());
        } finally { c.end(); }
        log.info("qa-work ok i={}", i);
      } else if (path.equals("/error")) {
        log.error("qa-work failed i={}", i);
        throw new IllegalStateException("qa boom java-manual i=" + i);
      } else code = 404;
    } catch (Exception e) {
      code = 500;
      span.recordException(e);
      span.setStatus(StatusCode.ERROR, e.getMessage());
    }
    span.setAttribute("http.response.status_code", code);
    reqs.add(1, Attributes.of(AttributeKey.stringKey("http.route"), path, AttributeKey.longKey("http.response.status_code"), (long) code));
    dur.record((System.nanoTime() - t0) / 1e6, Attributes.of(AttributeKey.stringKey("http.route"), path));
    byte[] body = (code == 200 ? "ok" : "error").getBytes();
    ex.sendResponseHeaders(code, body.length);
    ex.getResponseBody().write(body);
    ex.close();
    span.end();
  }
}
