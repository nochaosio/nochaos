package io.nochaos.oop.stream.patterns;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import org.junit.jupiter.api.Test;

class EvidenceTest {
    static final ObjectMapper JSON = new ObjectMapper();

    @Test
    void stormEvidenceHasTheAttemptDistribution() throws Exception {
        Episode e = Episode.start("t1", "prod", Episode.RETRY_STORM, "checkout", "payment", "POST /charge", 0);
        e.attempts = new long[] {50, 0, 20, 0, 0, 3};
        e.calls = 128;
        e.retryCalls = 55;
        e.retriedParents = 23;
        e.peakRetryRatio = 0.42;
        e.peakAttempts = 3.4;
        e.point(0).retries = 55;
        JsonNode n = JSON.readTree(Evidence.json(e));
        assertEquals(6, n.get("attempts_distribution").size());
        assertEquals("6+", n.get("attempts_distribution").get(5).get("attempts").asText());
        assertEquals(20, n.get("attempts_distribution").get(2).get("requests").asLong());
        assertEquals(0.42, n.get("retry_ratio").asDouble(), 1e-9);
        assertEquals(1, n.get("minutes").size());
        assertEquals("1970-01-01T00:00:00Z", n.get("minutes").get(0).get("minute").asText());
        Evidence.describe(e);
        assertEquals("checkout retried payment POST /charge 3.4× per request; 42% of calls were retries (23 retried requests)", e.summary);
        assertEquals("high", e.severity);
    }

    @Test
    void breakerEvidenceSaysWhatItRestsOn() throws Exception {
        Episode e = Episode.start("t1", "prod", Episode.CIRCUIT_BREAKER, "checkout", "payment", "", 0);
        e.inferred = true;
        e.errorRateBefore = 0.8;
        e.callsPerMinBefore = 60;
        e.callsPerMinDuring = 3;
        e.burstStartMs = 0;
        e.openStartMs = 30_000;
        e.lastSeen = 120_000;
        JsonNode n = JSON.readTree(Evidence.json(e));
        assertEquals("inferred", n.get("detection").asText());
        assertEquals(0.95, n.get("call_rate_drop").asDouble(), 1e-9);
        assertEquals(30, n.get("burst_s").asLong());
        assertEquals(90, n.get("open_s").asLong());
        assertTrue(n.get("caller_traffic_ratio").isNull(), "unknown, not zero");
        assertTrue(n.get("recovered_at").isNull());
        assertEquals("checkout stopped calling payment after 80% of calls failed: calls fell 95% for 90 s; no recovery seen yet", Evidence.summary(e));
        assertEquals("medium", Evidence.severity(e));
    }

    @Test
    void cascadeSummaryReadsRootFirst() {
        Episode e = Episode.start("t1", "prod", Episode.CASCADE, "checkout", "payment", "", 0);
        Hop a = new Hop();
        a.service = "payment";
        a.errorRate = 0.41;
        a.baselineRate = 0.01;
        a.startedAt = 0;
        Hop b = new Hop();
        b.service = "checkout";
        b.errorRate = 0.12;
        b.startedAt = 150_000;
        e.hops = List.of(a, b);
        assertEquals("Errors in payment (41% vs 1% before) spread to checkout (12%) within 2 min", Evidence.summary(e));
        assertEquals("medium", Evidence.severity(e));
    }

    @Test
    void durationsReadNaturally() {
        assertEquals("0 s", Evidence.duration(-5));
        assertEquals("90 s", Evidence.duration(90_000));
        assertEquals("5 min", Evidence.duration(300_000));
        assertEquals("1 h 5 min", Evidence.duration(3_900_000));
    }

    @Test
    void confidenceNeverGoesDown() {
        Episode e = new Episode();
        e.raise(Episode.CONFIRMED);
        e.raise(Episode.SUSPECTED);
        assertEquals(Episode.CONFIRMED, e.confidence);
        Episode f = new Episode();
        f.raise(Episode.LIKELY);
        assertEquals(Episode.LIKELY, f.confidence);
    }
}
