package qa;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.RestClient;
import java.util.Map;

// Spring Boot sem código OpenTelemetry: o Java agent instrumenta MVC, RestClient, Lettuce e Logback.
@SpringBootApplication
@RestController
public class App {
  private static final Logger log = LoggerFactory.getLogger(App.class);
  private final RestClient http = RestClient.create();
  private final StringRedisTemplate redis;
  public App(StringRedisTemplate redis) { this.redis = redis; }

  public static void main(String[] args) { SpringApplication.run(App.class, args); }

  @GetMapping("/work")
  public Map<String, Object> work(@RequestParam(defaultValue = "0") String i) {
    http.get().uri("http://qa-langs-downstream/").retrieve().toBodilessEntity();
    redis.opsForValue().increment("qa:java:auto");
    log.info("qa-work ok i={}", i);
    return Map.of("ok", true);
  }

  @GetMapping("/error")
  public String error(@RequestParam(defaultValue = "0") String i) {
    log.error("qa-work failed i={}", i);
    throw new IllegalStateException("qa boom java i=" + i);
  }
}
