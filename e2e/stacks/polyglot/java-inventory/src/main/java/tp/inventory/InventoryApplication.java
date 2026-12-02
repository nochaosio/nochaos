package tp.inventory;

import java.math.BigDecimal;
import java.time.Duration;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClient;

/**
 * java-inventory: Spring Boot service instrumented only by the OpenTelemetry
 * Java agent (-javaagent in the Dockerfile): Spring MVC, JDBC, Lettuce and
 * RestClient spans and the Logback logs come from the agent, not from code.
 */
@SpringBootApplication
@RestController
public class InventoryApplication {
  private static final Logger log = LoggerFactory.getLogger(InventoryApplication.class);

  private final JdbcTemplate db;
  private final StringRedisTemplate redis;
  private final RestClient pricing;

  public InventoryApplication(JdbcTemplate db, StringRedisTemplate redis, @Value("${pricing.url:http://go-pricing:8080}") String pricingUrl) {
    this.db = db;
    this.redis = redis;
    this.pricing = RestClient.builder().baseUrl(pricingUrl).build();
    db.execute("CREATE TABLE IF NOT EXISTS stock (sku TEXT PRIMARY KEY, qty INT NOT NULL)");
  }

  public static void main(String[] args) {
    SpringApplication.run(InventoryApplication.class, args);
  }

  @GetMapping("/healthz")
  public String health() {
    return "ok";
  }

  @GetMapping("/stock/{sku}")
  public ResponseEntity<Map<String, Object>> stock(@PathVariable String sku) {
    if (sku.startsWith("MISSING")) {
      return ResponseEntity.status(404).body(Map.of("error", "unknown sku " + sku));
    }
    db.update("INSERT INTO stock (sku, qty) VALUES (?, 100) ON CONFLICT (sku) DO NOTHING", sku);
    Integer qty = db.queryForObject("SELECT qty FROM stock WHERE sku = ?", Integer.class, sku);
    String cached = redis.opsForValue().get("price:" + sku);
    BigDecimal price;
    if (cached != null) {
      price = new BigDecimal(cached);
    } else {
      @SuppressWarnings("unchecked")
      Map<String, Object> quote = pricing.get().uri("/price/{sku}", sku).retrieve().body(Map.class);
      price = new BigDecimal(String.valueOf(quote.get("price")));
      redis.opsForValue().set("price:" + sku, price.toPlainString(), Duration.ofSeconds(20));
    }
    log.info("stock for {}: {} units at {}", sku, qty, price);
    return ResponseEntity.ok(Map.of("sku", sku, "qty", qty, "price", price));
  }
}
