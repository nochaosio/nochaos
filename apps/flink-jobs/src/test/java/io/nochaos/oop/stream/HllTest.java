package io.nochaos.oop.stream;

import static org.junit.jupiter.api.Assertions.assertTrue;

import io.nochaos.oop.stream.insights.Hll;
import java.nio.ByteBuffer;
import org.junit.jupiter.api.Test;

class HllTest {
    @Test
    void hllEstimateWithinThreePercent() {
        Hll h = new Hll();
        int n = 200_000;
        for (int i = 0; i < n; i++) h.add(Hll.hash(ByteBuffer.allocate(16).putLong(i).putLong(i * 31L).array()));
        double err = Math.abs(h.estimate() - n) / (double) n;
        assertTrue(err < 0.03, "error " + err);
    }
}
