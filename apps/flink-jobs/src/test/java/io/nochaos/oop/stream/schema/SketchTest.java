package io.nochaos.oop.stream.schema;

import static org.junit.jupiter.api.Assertions.*;

import io.opentelemetry.proto.common.v1.AnyValue;
import org.junit.jupiter.api.Test;

class SketchTest {
    static long estimateOf(int n, int offset) {
        byte[] s = Sketch.create();
        for (int i = 0; i < n; i++) Sketch.add(s, Sketch.hash(AnyValue.newBuilder().setStringValue("user-" + (i + offset)).build()));
        return Sketch.estimate(s);
    }

    @Test
    void estimatesWithinItsError() {
        assertEquals(0, Sketch.estimate(Sketch.create()));
        assertEquals(0, Sketch.estimate(null));
        assertEquals(1, estimateOf(1, 0));
        long ten = estimateOf(10, 0);
        assertTrue(ten >= 9 && ten <= 11, "10 -> " + ten);
        for (int n : new int[] {1000, 10_000, 100_000}) {
            long e = estimateOf(n, 0);
            assertTrue(Math.abs(e - n) < n * 0.3, n + " -> " + e);
        }
    }

    @Test
    void repeatedValuesCountOnce() {
        byte[] s = Sketch.create();
        for (int i = 0; i < 10_000; i++) Sketch.add(s, Sketch.hash(AnyValue.newBuilder().setIntValue(i % 5).build()));
        assertEquals(5, Sketch.estimate(s));
    }

    @Test
    void mergeIsUnion() {
        byte[] a = Sketch.create(), b = Sketch.create();
        for (int i = 0; i < 500; i++) Sketch.add(a, Sketch.hash(AnyValue.newBuilder().setIntValue(i).build()));
        for (int i = 250; i < 750; i++) Sketch.add(b, Sketch.hash(AnyValue.newBuilder().setIntValue(i).build()));
        Sketch.merge(a, b);
        long e = Sketch.estimate(a);
        assertTrue(Math.abs(e - 750) < 750 * 0.3, "750 -> " + e);
    }

    @Test
    void hashIsStableAndTypeAware() {
        AnyValue s = AnyValue.newBuilder().setStringValue("42").build();
        AnyValue i = AnyValue.newBuilder().setIntValue(42).build();
        assertEquals(Sketch.hash(s), Sketch.hash(AnyValue.newBuilder().setStringValue("42").build()));
        assertNotEquals(Sketch.hash(s), Sketch.hash(i));
        // Fixed value: the hash must not depend on the JVM (sketches live in checkpoints).
        assertEquals(Sketch.mix(((1L << 56) ^ "42".hashCode()) + 0x9E3779B97F4A7C15L), Sketch.hash(s));
    }
}
