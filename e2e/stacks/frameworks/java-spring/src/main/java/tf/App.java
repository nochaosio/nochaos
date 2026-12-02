package tf;

import java.util.Map;
import org.bson.Document;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClient;

/**
 * The common endpoint contract of the framework test apps (see stacks/frameworks/README.md).
 * Zero-code instrumentation: the OpenTelemetry Java agent covers Spring MVC, JDBC, Lettuce,
 * the MongoDB driver, RestClient and Logback.
 */
@SpringBootApplication
@RestController
public class App {
  private static final Logger log = LoggerFactory.getLogger(App.class);
  private static final String NAME = "tf-java-spring";
  private final JdbcTemplate jdbc;
  private final StringRedisTemplate redis;
  private final MongoTemplate mongo;
  private final RestClient http = RestClient.create();
  private long custom = 0;

  public App(JdbcTemplate jdbc, StringRedisTemplate redis, MongoTemplate mongo) {
    this.jdbc = jdbc;
    this.redis = redis;
    this.mongo = mongo;
  }

  public static void main(String[] args) {
    SpringApplication.run(App.class, args);
  }

  @GetMapping("/ok")
  public Map<String, Object> ok() {
    return Map.of("ok", true, "app", NAME);
  }

  @GetMapping("/redis")
  public Map<String, Object> redis() {
    redis.opsForValue().set("tf:" + NAME, "hit");
    return Map.of("value", redis.opsForValue().get("tf:" + NAME));
  }

  @GetMapping("/db")
  public Map<String, Object> db() {
    jdbc.update("INSERT INTO visits(app) VALUES (?)", NAME);
    Long n = jdbc.queryForObject("SELECT count(*) FROM visits WHERE app = ?", Long.class, NAME);
    return Map.of("count", n);
  }

  @GetMapping("/mongo")
  public Map<String, Object> mongo() {
    mongo.getCollection("visits").insertOne(new Document("app", NAME));
    return Map.of("count", mongo.getCollection("visits").countDocuments(new Document("app", NAME)));
  }

  @GetMapping("/all")
  public Map<String, Object> all() {
    return Map.of("redis", redis().get("value"), "db", db().get("count"), "mongo", mongo().get("count"));
  }

  @GetMapping("/error")
  public Map<String, Object> error() {
    throw new IllegalStateException("tf: injected failure");
  }

  @GetMapping("/slow")
  public Map<String, Object> slow(@RequestParam(defaultValue = "500") long ms) throws InterruptedException {
    Thread.sleep(ms);
    return Map.of("slept_ms", ms);
  }

  @GetMapping("/log")
  public Map<String, Object> log(@RequestParam(defaultValue = "info") String level, @RequestParam(defaultValue = "tf log line") String msg) {
    switch (level) {
      case "error" -> log.error("{}", msg);
      case "warn" -> log.warn("{}", msg);
      default -> log.info("{}", msg);
    }
    return Map.of("logged", level);
  }

  @GetMapping("/chain")
  public ResponseEntity<Map<String, Object>> chain(@RequestParam String to) {
    // URI.create: a String would be expanded as a template and re-encoded, breaking nested chain urls.
    ResponseEntity<String> r = http.get().uri(java.net.URI.create(to)).retrieve().toEntity(String.class);
    return ResponseEntity.status(HttpStatus.OK).body(Map.of("downstream", r.getStatusCode().value()));
  }

  @GetMapping("/metric")
  public Map<String, Object> metric(@RequestParam(defaultValue = "1") long n) {
    // The agent installs the SDK behind the API global; the counter reaches the platform with the runtime metrics.
    io.opentelemetry.api.GlobalOpenTelemetry.getMeter(NAME).counterBuilder("tf_custom_total").build().add(n);
    custom += n;
    return Map.of("custom", custom);
  }
}
